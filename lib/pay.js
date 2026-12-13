// Payment completion, credential delivery, and automatic Binance Pay API verification.
const config = require('../config');
const binance = require('./binance');
const { db, now, DAY, order, product, adminById, gateway, logActivity } = require('./db');
const sessions = require('./session');

const verifying = new Set();

const tx = db.transaction(id => {
  const o = order(id);
  if (!o) return { err: 'Order not found' };
  if (o.status === 'delivered') return { already: true, o };
  if (['rejected', 'cancelled'].includes(o.status)) return { err: 'Order is ' + o.status };
  const p = product(o.product_id);
  const s = db.prepare("SELECT * FROM stock WHERE product_id=? AND status='available' ORDER BY id LIMIT 1").get(o.product_id);
  if (!s) {
    db.prepare("UPDATE orders SET status='paid', paid_at=COALESCE(paid_at,?) WHERE id=?").run(now(), id);
    return { nostock: true, o, p };
  }
  const t = now();
  db.prepare("UPDATE stock SET status='sold', order_id=? WHERE id=?").run(id, s.id);
  db.prepare("UPDATE orders SET status='delivered', paid_at=COALESCE(paid_at,?), delivered_at=?, stock_id=?, expires_at=? WHERE id=?")
    .run(t, t, s.id, p?.days ? t + p.days * DAY : null, id);
  return { o: order(id), p, s };
});

async function send(admin, jid, text) {
  if (!admin) return false;
  const s = sessions.get(admin.session_id);
  if (!s || s.state !== 'connected') return false;
  try { await s.sock.sendMessage(jid, { text }); return true; } catch { return false; }
}

const credText = (o, p, s) =>
  `✅ *Payment Verified!*\nOrder: ${o.id}\nProduct: ${p?.name || 'Product'}\n\n👤 Username: ${s?.username || '-'}\n🔑 Password: ${s?.password || '-'}` +
  (p?.days ? `\n\n⏳ Validity: ${p.days} day${p.days === 1 ? '' : 's'}` : '') + '\n\nThank you! 🙏';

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
  if (await send(admin, r.o.chat_jid, credText(r.o, r.p, r.s))) db.prepare('UPDATE orders SET sent=1 WHERE id=?').run(r.o.id);
  logActivity({
    adminId: r.o.admin_id, type: 'order', title: `Order ${r.o.id} Delivered`,
    detail: `${r.p?.name || 'Product'} · ${config.money(r.o.amount)} · +${String(r.o.chat_jid || '').split('@')[0]}`,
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

// Re-send credentials that could not be sent (e.g. WhatsApp was reconnecting).
async function retryUnsent() {
  for (const o of db.prepare("SELECT * FROM orders WHERE status='delivered' AND sent=0 AND delivered_at>?").all(now() - 3 * DAY)) {
    const s = db.prepare('SELECT * FROM stock WHERE id=?').get(o.stock_id);
    if (await send(adminById(o.admin_id), o.chat_jid, credText(o, product(o.product_id), s))) db.prepare('UPDATE orders SET sent=1 WHERE id=?').run(o.id);
  }
}

setInterval(() => retryUnsent().catch(() => {}), 60000).unref();
setInterval(() => pollBinanceOrders().catch(() => {}), 20000).unref();
module.exports = { deliver, send, credText, verifyBinanceOrder, pollBinanceOrders };
