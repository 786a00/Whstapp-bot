// Payment completion, credential delivery, and automatic Binance Pay API verification.
const config = require('../config');
const binance = require('./binance');
const { db, now, DAY, ttlMs, fmtDuration, order, product, adminById, superAdmin, getSetting, gateway, getCustomerAccount, recordSoldHistory, logActivity } = require('./db');
const store = require('./store');
const sessions = require('./session');

const verifying = new Set();

const fmtStamp = ms => ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : 'No Expiry (Unlimited)';

const tx = db.transaction(id => {
  const o = order(id);
  if (!o) return { err: 'Order not found' };
  if (o.status === 'delivered') return { already: true, o };
  if (['rejected', 'cancelled'].includes(o.status)) return { err: 'Order is ' + o.status };
  const p = product(o.product_id);
  const isFile = p?.item_type === 'file';
  let s = null;
  if (!isFile) {
    s = db.prepare("SELECT * FROM stock WHERE product_id=? AND status='available' ORDER BY id LIMIT 1").get(o.product_id);
    if (!s) {
      db.prepare("UPDATE orders SET status='paid', paid_at=COALESCE(paid_at,?) WHERE id=?").run(now(), id);
      return { nostock: true, o, p };
    }
  }
  const t = now();
  const durMs = isFile ? 0 : ttlMs(p?.days, p?.hours);
  if (s) db.prepare("UPDATE stock SET status='sold', order_id=?, sold_at=? WHERE id=?").run(id, t, s.id);
  db.prepare("UPDATE orders SET status='delivered', paid_at=COALESCE(paid_at,?), delivered_at=?, stock_id=?, expires_at=? WHERE id=?")
    .run(t, t, s ? s.id : null, durMs ? t + durMs : null, id);
  const deliveredOrder = order(id);
  recordSoldHistory(deliveredOrder, p, s);
  return { o: deliveredOrder, p, s, isFile };
});

async function send(admin, jid, text) {
  if (!admin) return false;
  const s = sessions.get(admin.session_id);
  if (!s || s.state !== 'connected') return false;
  try {
    const r = await s.sock.sendMessage(jid, { text });
    if (r?.key?.id) {
      s.sent ||= new Map();
      s.sent.set(r.key.id, Date.now());
      while (s.sent.size > 500) s.sent.delete(s.sent.keys().next().value);
    }
    return true;
  } catch { return false; }
}

const credText = (o, p, s) => {
  if (p?.item_type === 'file') {
    return (
      `✅ *Payment Verified — File Unlocked!*\nOrder: ${o.id}\nFile: ${p?.name || 'Firmware File'}\n\n` +
      `🔗 Download Link:\n${p.file_url}\n` +
      (p.file_password ? `🔑 Password: \`${p.file_password}\`\n` : '') +
      '\nThank you! 🙏'
    );
  }
  const dur = fmtDuration(p?.days, p?.hours);
  return (
    `✅ *Payment Verified!*\nOrder: ${o.id}\nProduct: ${p?.name || 'Product'}\n\n👤 Username: ${s?.username || '-'}\n🔑 Password: ${s?.password || '-'}` +
    (dur ? `\n\n⏳ Validity: ${dur}` : '') +
    (o?.expires_at ? `\n⏰ Expires: ${fmtStamp(o.expires_at)}` : '') +
    '\n\nThank you! 🙏'
  );
};

async function sendCredentialsOnce(o, admin, p, s) {
  const session = admin && sessions.get(admin.session_id);
  if (!session || session.state !== 'connected') return false;
  const claimed = db.prepare("UPDATE orders SET sent=1 WHERE id=? AND status='delivered' AND sent=0").run(o.id);
  if (!claimed.changes) return false;
  const sent = await send(admin, o.chat_jid, credText(o, p, s));
  if (!sent) console.error(`[pay] Credential send for order ${o.id} failed or was unconfirmed; automatic duplicate sends are blocked.`);
  return sent;
}

function soldVerificationText(admin, o, p, s, opts = {}) {
  const isFile = p?.item_type === 'file';
  const dur = isFile ? 'Digital File Link' : (fmtDuration(p?.days, p?.hours) || 'Unlimited');
  const buyer = String(opts.buyerPhone || o.chat_jid || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  const brand = store.brandOf(admin.session_id);
  const custAcc = getCustomerAccount(admin.id, buyer);
  const remBal = opts.remainingBalance !== undefined ? opts.remainingBalance : custAcc?.balance;
  const balLine = (remBal !== undefined && remBal !== null)
    ? `\n💰 Remaining Balance: *${config.money(remBal)}*`
    : '';
  const credLines = isFile
    ? `🔗 File Link: ${p?.file_url || '-'}\n🔑 File Pass: \`${p?.file_password || 'None'}\`\n\n`
    : `👤 Username: \`${s?.username || '-'}\`\n🔑 Password: \`${s?.password || '-'}\`\n\n`;
  return (
    `🧾 *SOLD ${isFile ? 'FILE LINK' : 'ACCOUNT'} VERIFICATION*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `🏪 Store: *${brand}* (@${admin.username})\n` +
    `📦 ${isFile ? 'File' : 'Tool'}: *${p?.name || 'Product'}*\n` +
    `🆔 Order: *${o.id}*\n` +
    `💳 Paid: *${config.money(o.amount)}* (${o.provider || 'manual'}${o.txn ? ` · ${o.txn}` : ''})${balLine}\n` +
    `🙋 Buyer: +${buyer}\n\n` +
    credLines +
    `🕒 *Sold Time:* ${fmtStamp(o.delivered_at)}\n` +
    `⏳ *Validity:* ${dur}\n` +
    `⏰ *Expiry / Password Change Time:* ${fmtStamp(o.expires_at)}\n\n` +
    `🔄 Please update/change the password right when expiry time arrives.`
  );
}

// Notify owner/developer verification group(s) after a credential is delivered to the buyer.
async function notifySoldGroups(admin, o, p, s, opts = {}) {
  const msg = soldVerificationText(admin, o, p, s, opts);
  const sentTargets = new Set();
  const st = store.load(admin.session_id);
  if (st.soldNotify !== false && st.soldGroupJid && /@g\.us$/i.test(st.soldGroupJid)) {
    sentTargets.add(`${admin.session_id}:${st.soldGroupJid}`);
    await send(admin, st.soldGroupJid, msg);
  }
  const devGlobalJid = getSetting('dev_sold_group_jid', '').trim();
  const devGlobalOn = getSetting('dev_sold_group_global', '0') === '1';
  if (devGlobalOn && devGlobalJid && /@g\.us$/i.test(devGlobalJid)) {
    const sup = superAdmin();
    if (sup && !sentTargets.has(`${sup.session_id}:${devGlobalJid}`)) {
      await send(sup, devGlobalJid, msg);
    }
  }
}

// Send timetable, credentials, payment & remaining balance directly to the panel's paired WhatsApp inbox (and owner phone if distinct).
async function notifyPairedInbox(admin, o, p, s, opts = {}) {
  if (!admin) return;
  const sess = sessions.get(admin.session_id);
  if (!sess || sess.state !== 'connected') return;
  const msg = soldVerificationText(admin, o, p, s, opts);
  const targets = new Set();
  const pairedNum = String(sess.sock?.user?.id || '').split(':')[0].split('@')[0].replace(/\D/g, '');
  if (pairedNum) targets.add(pairedNum + '@s.whatsapp.net');
  const adminNum = String(admin.phone || '').replace(/\D/g, '');
  if (adminNum.length >= 8 && adminNum !== pairedNum) targets.add(adminNum + '@s.whatsapp.net');
  for (const jid of targets) {
    await send(admin, jid, msg).catch(() => {});
  }
}

async function notifySale(admin, o, p, s, opts = {}) {
  await notifySoldGroups(admin, o, p, s, opts).catch(() => {});
  await notifyPairedInbox(admin, o, p, s, opts).catch(() => {});
}

// Call once payment is confirmed (Binance Pay API verification, JazzCash callback, or admin approval). Safe to call twice.
async function deliver(id) {
  const r = tx(id);
  if (r.err || r.already) return r;
  const admin = adminById(r.o.admin_id);
  if (r.nostock) {
    await send(admin, r.o.chat_jid, `✅ Payment received (Order ${r.o.id}), but stock is currently sold out. The owner will send your account shortly.`);
    const me = admin && sessions.get(admin.session_id)?.sock?.user?.id;
    if (me) await send(admin, me.split(':')[0].split('@')[0] + '@s.whatsapp.net', `⚠️ Order ${r.o.id} is PAID, but "${r.p?.name || 'Product'}" is out of stock. Add stock, then run ${'.approve ' + r.o.id}.`);
    return r;
  }
  await sendCredentialsOnce(r.o, admin, r.p, r.s);
  await notifySale(admin, r.o, r.p, r.s).catch(() => {});
  logActivity({
    adminId: r.o.admin_id, type: 'order', title: `Order ${r.o.id} Delivered`,
    detail: `${r.p?.name || 'Product'} · ${config.money(r.o.amount)} · ${r.s?.username || ''} · +${String(r.o.chat_jid || '').split('@')[0]}`,
    actor: String(r.o.chat_jid || '').split('@')[0],
  });
  return r;
}

// Verify a pending Binance Pay order directly via Binance's signed Order Query API.
async function verifyBinanceOrder(orderId) {
  const id = String(orderId || '').trim().toUpperCase();
  const o = order(id);
  if (!o) return { err: 'Order not found' };
  if (o.status === 'delivered') return { already: true, paid: true, status: 'PAID', o };
  if (o.provider !== 'binance') return { err: 'Order does not use Binance Pay' };
  if (o.status === 'paid') {
    const dr = await deliver(o.id);
    return { paid: true, status: 'PAID', ...dr };
  }
  if (o.status !== 'pending') return { paid: false, status: o.status, o };
  if (verifying.has(o.id)) return { busy: true, status: 'CHECKING', o };

  verifying.add(o.id);
  try {
    const admin = adminById(o.admin_id);
    const cfg = admin ? gateway(admin).binance : null;
    if (!cfg?.enabled || !cfg.apiKey || !cfg.apiSecret) {
      return { err: 'Binance Pay is not configured for this account' };
    }
    const res = await binance.queryOrder(cfg, o.id);
    const st = String(res.status || 'INITIAL').toUpperCase();
    if (st === 'PAID') {
      const paidAmt = Number(res.orderAmount);
      if (Number.isFinite(paidAmt) && paidAmt + 0.01 < Number(o.amount || 0)) {
        return { err: `Underpaid amount received (${paidAmt} < ${o.amount})` };
      }
      const expectedCurr = binance.currencyOf(cfg);
      if (res.currency && expectedCurr && String(res.currency).toUpperCase() !== expectedCurr) {
        return { err: `Currency mismatch (${res.currency} vs ${expectedCurr})` };
      }
      const txnId = String(res.transactionId || res.prepayId || '').trim();
      if (txnId) {
        const dup = db.prepare('SELECT id FROM orders WHERE admin_id=? AND UPPER(txn)=UPPER(?) AND id!=?').get(o.admin_id, txnId, o.id);
        if (dup) return { err: `Duplicate Binance transaction (${txnId})` };
        db.prepare("UPDATE orders SET txn=COALESCE(NULLIF(?,''), txn) WHERE id=? AND status='pending'").run(txnId, o.id);
      }
      const dr = await deliver(o.id);
      return { paid: true, status: 'PAID', transactionId: txnId, ...dr };
    }
    if (['CANCELED', 'CANCELLED', 'EXPIRED', 'ERROR'].includes(st)) {
      db.prepare("UPDATE orders SET status='failed', note=? WHERE id=? AND status='pending'").run('Binance: ' + st, o.id);
      return { paid: false, status: st };
    }
    return { paid: false, status: st };
  } catch (e) {
    return { err: e.message || String(e) };
  } finally {
    verifying.delete(o.id);
  }
}

async function pollBinanceOrders() {
  const pending = db.prepare("SELECT id, admin_id FROM orders WHERE provider='binance' AND status='pending' AND created>? ORDER BY created DESC LIMIT 25")
    .all(now() - 2 * DAY);
  for (const row of pending) {
    const admin = adminById(row.admin_id);
    const cfg = admin ? gateway(admin).binance : null;
    if (!cfg?.enabled || !cfg.apiKey || !cfg.apiSecret) continue;
    await verifyBinanceOrder(row.id).catch(() => {});
  }
}

// Retry orders not yet attempted; the atomic sent claim prevents overlapping duplicate sends.
async function retryUnsent() {
  for (const o of db.prepare("SELECT * FROM orders WHERE status='delivered' AND sent=0 AND COALESCE(provider,'')!='wallet' AND delivered_at>?").all(now() - 3 * DAY)) {
    const s = db.prepare('SELECT * FROM stock WHERE id=?').get(o.stock_id);
    await sendCredentialsOnce(o, adminById(o.admin_id), product(o.product_id), s);
  }
}

setInterval(() => retryUnsent().catch(() => {}), 60000).unref();
setInterval(() => pollBinanceOrders().catch(() => {}), 20000).unref();
module.exports = { deliver, send, credText, soldVerificationText, notifySoldGroups, notifyPairedInbox, notifySale, verifyBinanceOrder, pollBinanceOrders };
