// Tool-rental store: customers buy a digital account on WhatsApp, pay via Binance Pay (auto-verified), JazzCash, or manual TID.
const { cmd } = require('../lib/commands');
const D = require('../lib/db'); const { db } = D;
const pay = require('../lib/pay');
const binance = require('../lib/binance');
const config = require('../config');
const ST = 'store';

const STATUS = {
  pending: '⏳ Awaiting payment',
  review: '🔎 Under verification',
  paid: '💰 Paid (awaiting stock)',
  delivered: '✅ Delivered',
  failed: '❌ Failed / Expired',
  rejected: '🚫 Rejected',
};

function methods(a) {
  const g = D.gateway(a);
  const m = [];
  if (g.binance?.enabled && g.binance.apiKey && g.binance.apiSecret) m.push('binance');
  if (g.jazzcash?.enabled && g.jazzcash.merchantId && D.getPublicUrl()) m.push('jazzcash');
  if (g.manual) m.push('manual');
  return m;
}

cmd({ name: 'store', alias: ['tools', 'rent'], category: ST, desc: 'Browse available tools & pricing', run: c => {
  const list = db.prepare('SELECT * FROM products WHERE admin_id=? AND active=1 ORDER BY id').all(c.admin.id);
  if (!list.length) return c.reply('No tools are currently available in the store.');
  c.reply(
    '🛒 *Available Tools*\n\n' +
    list.map(p => {
      const dur = D.fmtDuration(p.days, p.hours);
      return `*${p.id}.* ${p.name}\n   💵 ${config.money(p.price)}${dur ? ` / ${dur}` : ''} — ${D.stockCount(p.id) ? '✅ In stock' : '❌ Out of stock'}` +
        (p.description ? '\n   ' + p.description : '');
    }).join('\n\n') +
    `\n\nTo purchase: *${c.prefix}buy <number>*`
  );
}});

cmd({ name: 'buy', category: ST, desc: 'Buy a tool: .buy 1', run: async c => {
  if (c.isGroup) return c.reply('🔒 Please purchase in private chat so your account credentials stay private.');
  const p = D.product(+c.args[0]);
  if (!p || p.admin_id !== c.admin.id || !p.active) return c.reply(`Tool not found. Browse available tools with ${c.prefix}store`);
  if (!D.stockCount(p.id)) return c.reply('😔 This tool is currently out of stock.');
  const m = methods(c.admin);
  if (!m.length) return c.reply('No payment method is configured yet. Please contact the owner.');
  if (db.prepare("SELECT COUNT(*) n FROM orders WHERE admin_id=? AND chat_jid=? AND status IN ('pending','review') AND created>?").get(c.admin.id, c.from, Date.now() - 86400000).n >= 3) {
    return c.reply(`You already have 3 pending orders. Please complete or check them first (${c.prefix}myorders).`);
  }

  const reqMethod = (c.args[1] || '').toLowerCase();
  const provider = m.includes(reqMethod) ? reqMethod : m[0];
  const o = D.createOrder({ admin_id: c.admin.id, product_id: p.id, chat_jid: c.from, amount: p.price, provider });

  if (provider === 'binance') {
    const g = D.gateway(c.admin);
    try {
      const bp = await binance.createOrder(g.binance, { tradeNo: o.id, amount: p.price, goodsName: p.name });
      db.prepare('UPDATE orders SET gw_ref=?, pay_url=? WHERE id=?').run(bp.prepayId || '', bp.checkoutUrl || '', o.id);
      const curr = binance.currencyOf(g.binance);
      const altManual = m.includes('manual') ? `\n\nOr pay manually: *${c.prefix}buy ${p.id} manual*` : '';
      return c.reply(
        `🧾 *Order ${o.id}*\n${p.name} — *${config.money(p.price)}* (${curr})\n\n` +
        `🟡 *Pay securely with Binance Pay:*\n${bp.checkoutUrl}\n\n` +
        `⚡ Payment is verified automatically — once paid, your account details will be sent here automatically.\n` +
        `Instant check: *${c.prefix}verify ${o.id}*${altManual}`
      );
    } catch (e) {
      db.prepare("UPDATE orders SET status='failed', note=? WHERE id=?").run(String(e.message || e).slice(0, 120), o.id);
      const fallback = m.includes('manual') ? `\n\nYou can still use manual payment: *${c.prefix}buy ${p.id} manual*` : '';
      return c.reply(`❌ Could not create Binance Pay checkout: ${e.message}${fallback}`);
    }
  }

  if (provider === 'jazzcash') {
    return c.reply(
      `🧾 *Order ${o.id}*\n${p.name} — ${config.money(p.price)}\n\n` +
      `💳 Pay via online checkout:\n${D.getPublicUrl()}/pay/${o.id}\n\n` +
      `Your account will be delivered here automatically as soon as payment completes.` +
      (m.includes('manual') ? `\n\nOr manual payment: ${c.prefix}buy ${p.id} manual` : '')
    );
  }

  c.reply(
    `🧾 *Order ${o.id}*\n${p.name} — ${config.money(p.price)}\n\n` +
    `${D.gateway(c.admin).manual}\n\n` +
    `After sending payment, submit your transaction ID:\n*${c.prefix}paid ${o.id} <Transaction ID>*`
  );
}});

cmd({ name: 'verify', alias: ['checkpay', 'checkorder'], category: ST, desc: 'Verify a Binance Pay order immediately (.verify ORDER)', run: async c => {
  const id = (c.args[0] || '').toUpperCase();
  const o = D.order(id);
  if (!o || o.admin_id !== c.admin.id || (!c.isOwner && o.chat_jid !== c.from)) {
    return c.reply(`Order not found. Example: ${c.prefix}verify O1A2B3C4`);
  }
  if (o.provider !== 'binance') {
    return c.reply(`Order *${o.id}* status: ${STATUS[o.status] || o.status}`);
  }
  const r = await pay.verifyBinanceOrder(o.id);
  if (r.err) return c.reply(`❌ Verification error: ${r.err}`);
  if (r.already) return c.reply(`✅ Order *${o.id}* is already delivered. Use *${c.prefix}resend ${o.id}* to view your credentials.`);
  if (r.paid) {
    return c.reply(r.nostock
      ? `✅ Payment confirmed for *${o.id}*, awaiting stock restock.`
      : `✅ Payment verified via Binance Pay! Credentials for *${o.id}* have been delivered.`);
  }
  c.reply(`⏳ Order *${o.id}* status on Binance Pay: *${r.status || 'PENDING'}*. Complete the payment in your Binance app and check again.`);
}});

cmd({ name: 'paid', category: ST, desc: 'Submit manual payment TID: .paid ORDER TID', run: async c => {
  const [id, tid] = [(c.args[0] || '').toUpperCase(), c.args[1] || ''];
  const o = D.order(id);
  if (!o || o.admin_id !== c.admin.id || o.chat_jid !== c.from) return c.reply(`Order not found. Example: ${c.prefix}paid O1A2B3C4 12345678`);
  if (o.provider === 'binance') return c.reply(`🟡 Order *${o.id}* uses Binance Pay auto-verification.\nCheck now with: *${c.prefix}verify ${o.id}*`);
  if (o.provider !== 'manual') return c.reply('This order uses an online payment link; please open the checkout link to pay.');
  if (o.status !== 'pending') return c.reply('Current order status: ' + (STATUS[o.status] || o.status));
  if (!/^[A-Za-z0-9-]{6,30}$/.test(tid)) return c.reply('Please enter a valid Transaction ID (6-30 letters/numbers).');
  if (db.prepare('SELECT 1 FROM orders WHERE admin_id=? AND UPPER(txn)=UPPER(?) AND id!=?').get(c.admin.id, tid, o.id)) {
    return c.reply('❌ This Transaction ID has already been used.');
  }
  db.prepare("UPDATE orders SET txn=?, status='review' WHERE id=?").run(tid, o.id);
  await c.reply('🔎 Thank you! Your payment is under verification and your account will be sent shortly.');
  const me = c.sock.user.id.split(':')[0].split('@')[0] + '@s.whatsapp.net';
  await c.sock.sendMessage(me, {
    text: `💰 *New Payment Claim*\nOrder: ${o.id}\nProduct: ${D.product(o.product_id).name}\nAmount: ${config.money(o.amount)}\nTID: ${tid}\nCustomer: +${c.num(c.from)}\n\nVerify your account and run:\n${c.prefix}approve ${o.id}\nOr: ${c.prefix}reject ${o.id}`,
  });
}});

cmd({ name: 'myorders', category: ST, desc: 'View your recent orders', run: c => {
  const r = db.prepare('SELECT o.*, p.name pn FROM orders o JOIN products p ON p.id=o.product_id WHERE o.admin_id=? AND o.chat_jid=? ORDER BY o.created DESC LIMIT 5').all(c.admin.id, c.from);
  c.reply(r.length
    ? r.map(o =>
        `*${o.id}* ${o.pn} — ${config.money(o.amount)}\n${STATUS[o.status] || o.status}` +
        (o.expires_at ? '\n⏳ Expires: ' + new Date(o.expires_at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '')
      ).join('\n\n') + `\n\nResend credentials: ${c.prefix}resend <order>`
    : 'You have no orders yet.');
}});

cmd({ name: 'resend', category: ST, desc: 'Resend delivered account details', run: async c => {
  const o = D.order((c.args[0] || '').toUpperCase());
  if (!o || o.admin_id !== c.admin.id || o.chat_jid !== c.from || o.status !== 'delivered') return c.reply('Delivered order not found.');
  await c.reply(pay.credText(o, D.product(o.product_id), db.prepare('SELECT * FROM stock WHERE id=?').get(o.stock_id)));
}});

cmd({ name: 'approve', category: ST, owner: true, desc: 'Approve payment and send credentials', run: async c => {
  const o = D.order((c.args[0] || '').toUpperCase());
  if (!o || o.admin_id !== c.admin.id) return c.reply('Order not found.');
  const r = await pay.deliver(o.id);
  c.reply(r.err ? '❌ ' + r.err : r.already ? 'Already delivered.' : r.nostock ? '⚠️ Out of stock. Please add stock first.' : '✅ Credentials delivered to customer.');
}});

cmd({ name: 'reject', category: ST, owner: true, desc: 'Reject a pending order', run: async c => {
  const o = D.order((c.args[0] || '').toUpperCase());
  if (!o || o.admin_id !== c.admin.id || o.status === 'delivered') return c.reply('Order not found or cannot be rejected.');
  db.prepare("UPDATE orders SET status='rejected' WHERE id=?").run(o.id);
  await c.sock.sendMessage(o.chat_jid, { text: `❌ Payment for Order ${o.id} could not be verified. Please contact the owner if you have any questions.` });
  c.reply('🚫 Rejected.');
}});

cmd({ name: 'setsoldgroup', alias: ['soldgroup', 'verifygroup', 'loggroup'], category: ST, owner: true, desc: 'Set this group as the Developer/Owner sold-account verification log group', run: async c => {
  const arg = (c.args[0] || '').trim();
  if (arg.toLowerCase() === 'off') {
    c.settings.soldGroupJid = '';
    c.save();
    return c.reply('🔕 Sold-account verification group logging disabled.');
  }
  if (/^\d[\w.-]*@g\.us$/i.test(arg)) {
    c.settings.soldGroupJid = arg;
    c.settings.soldNotify = true;
    c.save();
    return c.reply(`✅ Sold-account verification logs set to: \`${arg}\``);
  }
  if (c.isGroup) {
    c.settings.soldGroupJid = c.from;
    c.settings.soldNotify = true;
    c.save();
    const meta = await c.meta().catch(() => null);
    return c.reply(`✅ *Sold-Account Verification Group Connected!*\nGroup: *${meta?.subject || c.from}*\n\nWhenever an account is sold & delivered, its username, password, sold time, and expiry time will be posted here.`);
  }
  const cur = c.settings.soldGroupJid;
  c.reply(
    `🧾 *Sold-Account Verification Group*\nCurrent: ${cur ? `\`${cur}\`` : '_Not set_'}\n\n` +
    `Run *${c.prefix}setsoldgroup* inside your Owner/Developer WhatsApp group to link it, or run *${c.prefix}setsoldgroup off* to disable.`
  );
}});

cmd({ name: 'addstock', category: ST, owner: true, desc: '.addstock <toolNo> user:pass', run: c => {
  const p = D.product(+c.args[0]), line = c.args.slice(1).join(' '), i = line.indexOf(':');
  if (!p || p.admin_id !== c.admin.id || i < 1) return c.reply(`${c.prefix}addstock 1 username:password`);
  db.prepare('INSERT INTO stock(product_id,username,password,created) VALUES(?,?,?,?)').run(p.id, line.slice(0, i).trim(), line.slice(i + 1).trim(), Date.now());
  c.reply(`✅ ${p.name} stock: ${D.stockCount(p.id)}`);
}});
