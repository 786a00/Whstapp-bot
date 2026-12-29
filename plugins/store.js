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

function resolveCtxAccount(c, targetInput = '') {
  if (targetInput && c.isOwner) {
    const p = D.normPhone(targetInput);
    if (!p) return null;
    return D.ensureCustomerAccount(c.admin.id, { phone: p })?.account || null;
  }
  if (c.customerAcc) return D.getCustomerAccount(c.admin.id, c.customerAcc.phone) || c.customerAcc;
  const phone = c.customerPhone || D.normPhone(c.senderAlt) || D.normPhone(c.sender) || D.normPhone(c.from);
  const lid = c.customerLid || '';
  return D.ensureCustomerAccount(c.admin.id, { phone, lid, label: c.m?.pushName || '' })?.account || null;
}

function walletReceiptText(res) {
  const { o, p, s, account, balanceBefore, balanceAfter, isFile } = res;
  if (isFile || p?.item_type === 'file') {
    return (
      `✅ *File Purchased & Unlocked!*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `🆔 Order: *${o.id}*\n` +
      `📁 File: *${p?.name || 'File'}*\n\n` +
      `🔗 *Download Link:*\n${p?.file_url || '-'}\n` +
      (p?.file_password ? `🔑 *Archive Password:* \`${p.file_password}\`\n` : '') +
      `\n💳 *Wallet Receipt (+${account.phone})*\n` +
      `• Previous Balance: ${config.money(balanceBefore)}\n` +
      `• Deducted: *-${config.money(p.price)}*\n` +
      `• *Remaining Balance: ${config.money(balanceAfter)}*\n\n` +
      `Thank you! 🙏`
    );
  }
  const dur = D.fmtDuration(p?.days, p?.hours);
  const exp = o?.expires_at ? new Date(o.expires_at).toISOString().replace('T', ' ').slice(0, 19) + ' UTC' : '';
  return (
    `✅ *Tool Purchased & Delivered!*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `🆔 Order: *${o.id}*\n` +
    `📦 Tool: *${p?.name || 'Tool'}*\n\n` +
    `👤 *Username:* \`${s?.username || '-'}\`\n` +
    `🔑 *Password:* \`${s?.password || '-'}\`` +
    (dur ? `\n\n⏳ *Validity:* ${dur}` : '') +
    (exp ? `\n⏰ *Expires:* ${exp}` : '') +
    `\n\n💳 *Wallet Receipt (+${account.phone})*\n` +
    `• Previous Balance: ${config.money(balanceBefore)}\n` +
    `• Deducted: *-${config.money(p.price)}*\n` +
    `• *Remaining Balance: ${config.money(balanceAfter)}*\n\n` +
    `Thank you! 🙏`
  );
}

cmd({ name: 'balance', alias: ['bal', 'wallet', 'account'], category: ST, cooldownMs: 1000, desc: 'Check your per-number wallet & current balance', run: c => {
  if (c.isGroup && !(c.isOwner && c.args[0])) {
    return c.reply(`🔒 Run *${c.prefix}balance* in private chat to view your account wallet.`);
  }
  const acc = resolveCtxAccount(c, c.args[0]);
  if (!acc) return c.reply('❌ Could not find or create a phone account.');
  const txns = D.listWalletTxns(c.admin.id, { customerId: acc.id, limit: 5 });
  const txLines = txns.length
    ? '\n\n📜 *Recent Activity:*\n' + txns.map(t =>
        `• ${t.amount >= 0 ? `+${config.money(t.amount)}` : `-${config.money(Math.abs(t.amount))}`} — ${t.note || t.type} (Bal: ${config.money(t.balance_after)})`
      ).join('\n')
    : '';
  c.reply(
    `💳 *Customer Wallet Account*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `📱 Account Number: *+${acc.phone}*\n` +
    `💰 *Current Balance: ${config.money(acc.balance)}*\n` +
    `➕ Total Added: ${config.money(acc.total_added)}\n` +
    `🛒 Total Spent: ${config.money(acc.total_spent)}\n` +
    `📦 Orders: *${acc.orders_count || 0}* · Status: ${acc.active ? '✅ Active' : '⛔ Suspended'}` +
    txLines +
    `\n\n🛒 Select & buy a tool: *${c.prefix}buy*\n📋 View catalog: *${c.prefix}store*`
  );
}});

const forBuyer = (c, acc, list) => (acc ? list.map(p => D.priceFor(c.admin.id, p, acc.phone, c.customerPhone)) : list);

cmd({ name: 'store', alias: ['tools', 'rent'], category: ST, cooldownMs: 1000, desc: 'Browse available tools & pricing', run: c => {
  const raw = db.prepare('SELECT * FROM products WHERE admin_id=? AND active=1 ORDER BY id').all(c.admin.id);
  const inStock = raw.filter(p => p.item_type === 'file' || D.stockCount(p.id) > 0);
  if (!inStock.length) return c.reply('No tools or files are currently in stock.');
  const acc = !c.isGroup ? resolveCtxAccount(c) : null;
  const list = forBuyer(c, acc, inStock);
  const header = acc
    ? `🛒 *Available Tools & Files*\n💳 *Your Account (+${acc.phone}) Balance:* *${config.money(acc.balance)}*\n\n`
    : '🛒 *Available Tools & Files*\n\n';
  c.reply(
    header +
    list.map((p, idx) => {
      const isFile = p.item_type === 'file';
      const dur = isFile ? 'File Link' : D.fmtDuration(p.days, p.hours);
      const cnt = isFile ? 1 : D.stockCount(p.id);
      const canPay = acc && acc.balance + 1e-9 >= p.price;
      const stockTxt = isFile ? '📁 Instant File Link' : `✅ In stock (${cnt})`;
      return `*${idx + 1}.* ${p.name} _(ID: ${p.id})_\n   💵 ${config.money(p.price)}${dur ? ` / ${dur}` : ''} — ${stockTxt}` +
        (acc ? (canPay ? ' · ⚡ Ready' : ` · Need +${config.money(Math.max(0, p.price - acc.balance))}`) : '') +
        (p.description ? '\n   ' + p.description : '');
    }).join('\n\n') +
    `\n\nTo select & buy with your wallet: *${c.prefix}buy*\nPaid files only: *${c.prefix}files*`
  );
}});

cmd({ name: 'files', alias: ['paidfiles', 'buyfile'], category: ST, cooldownMs: 800, desc: 'Browse & buy paid file links with your balance', run: c => {
  if (c.isGroup) return c.reply('🔒 Please run *.files* in private chat to buy and receive download links.');
  const list = db.prepare("SELECT * FROM products WHERE admin_id=? AND active=1 AND item_type='file' ORDER BY id").all(c.admin.id);
  if (!list.length) return c.reply('No paid file links are currently available.');
  const acc = resolveCtxAccount(c);
  if (!acc) return c.reply('❌ Could not resolve your WhatsApp phone account.');
  const priced = forBuyer(c, acc, list);
  c.markBuyOpen({ choices: priced.map(p => ({ id: p.id, name: p.name, price: p.price })) });
  c.reply(
    `📁 *Paid File Links Store*\n` +
    `📱 Account: *+${acc.phone}* · 💰 Balance: *${config.money(acc.balance)}*\n\n` +
    priced.map((p, idx) => {
      const ready = acc.balance + 1e-9 >= p.price;
      return `*${idx + 1}.* ${p.name} — *${config.money(p.price)}*\n   📁 Instant Link${ready ? ' · ⚡ Ready with Wallet' : ` · Need +${config.money(Math.max(0, p.price - acc.balance))}`}`;
    }).join('\n\n') +
    `\n\n👉 *Reply with number (1-${list.length})* to unlock & pay from your balance.\nReply *0* to cancel.`
  );
}});

cmd({ name: 'buy', category: ST, cooldownMs: 200, desc: 'Select a tool or file to buy with your account balance (.buy or .buy 1)', run: async c => {
  if (c.isGroup) return c.reply('🔒 Please run *.buy* in private chat so your account balance and tool credentials stay private.');
  const acc = resolveCtxAccount(c);
  if (!acc) return c.reply('❌ Could not resolve your WhatsApp phone account.');

  const allList = forBuyer(c, acc, db.prepare('SELECT * FROM products WHERE admin_id=? AND active=1 ORDER BY id').all(c.admin.id));
  const availList = allList.filter(p => p.item_type === 'file' || D.stockCount(p.id) > 0);
  if (!allList.length) return c.reply('No tools or files are currently available in the store.');

  const firstArg = String(c.args[0] || '').trim();
  if (!firstArg) {
    if (!availList.length) return c.reply('😔 All tools are currently sold out. Please check back soon.');
    c.markBuyOpen({ choices: availList.map(p => ({ id: p.id, name: p.name, price: p.price })) });
    return c.reply(
      `🛒 *Select a Tool or File to Buy*\n` +
      `📱 Account: *+${acc.phone}* · 💰 Balance: *${config.money(acc.balance)}*\n\n` +
      availList.map((p, idx) => {
        const isFile = p.item_type === 'file';
        const dur = isFile ? 'File Link' : D.fmtDuration(p.days, p.hours);
        const cnt = isFile ? 1 : D.stockCount(p.id);
        const ready = cnt > 0 && acc.balance + 1e-9 >= p.price;
        const stTxt = isFile ? '📁 File Link' : `✅ Stock: ${cnt}`;
        return `*${idx + 1}.* ${p.name}${dur ? ` (${dur})` : ''} — *${config.money(p.price)}*\n   ${stTxt}${ready ? ' · ⚡ Instant Wallet Buy' : ''}`;
      }).join('\n\n') +
      `\n\n👉 *Reply with number (1-${availList.length})* to pay from your balance and receive credentials or download link.\nReply *0* to cancel.`
    );
  }

  let p = null;
  if (firstArg.startsWith('#id:')) {
    const pid = +firstArg.slice(4);
    p = allList.find(x => x.id === pid) || null;
  } else {
    const n = Math.floor(+firstArg);
    if (n > 0) p = allList.find(x => x.id === n) || availList[n - 1] || null;
  }
  if (!p) return c.reply(`Tool not found. Run *${c.prefix}buy* to view numbered tools.`);

  const reqMethod = (c.args[1] || '').toLowerCase();
  const m = methods(c.admin);

  if (!reqMethod || reqMethod === 'wallet') {
    const res = D.buyWithWalletTx({
      adminId: c.admin.id,
      phone: acc.phone,
      lid: acc.lid,
      chatJid: c.from,
      buyerPhone: c.customerPhone || acc.phone,
      productId: p.id,
      label: c.m?.pushName || '',
      actor: '+' + acc.phone,
    });
    if (res.ok) {
      if (await c.reply(walletReceiptText(res))) {
        db.prepare('UPDATE orders SET sent=1 WHERE id=?').run(res.o.id);
      }
      await pay.notifySale(c.admin, res.o, res.p, res.s, {
        remainingBalance: res.balanceAfter,
        buyerPhone: c.customerPhone || acc.phone,
      }).catch(() => {});
      return;
    }
    if (res.suspended) return c.reply(`⛔ ${res.err}`);
    if (res.nostock) {
      return c.reply(`😔 *${p.name}* is currently out of stock.\n💰 Your balance (*${config.money(res.account.balance)}*) was NOT deducted.`);
    }
    if (res.insufficient) {
      const alt = m.length ? `\n\nOr pay directly via ${m[0]}: *${c.prefix}buy ${p.id} ${m[0]}*` : '';
      return c.reply(
        `❌ *Insufficient Wallet Balance*\n` +
        `📱 Account: *+${res.account.phone}*\n` +
        `📦 Tool: *${p.name}* — *${config.money(p.price)}*\n` +
        `💰 Current Balance: *${config.money(res.account.balance)}*\n` +
        `➕ Amount Needed: *${config.money(res.need)}*\n\n` +
        `Please send *${config.money(res.need)}* to the admin to add balance to *+${res.account.phone}*.${alt}`
      );
    }
    return c.reply(`❌ ${res.err || 'Could not complete wallet purchase.'}`);
  }

  if (p.item_type !== 'file' && !D.stockCount(p.id)) return c.reply('😔 This tool is currently out of stock.');
  if (!m.length) return c.reply('No external payment method is configured yet. Use your wallet balance or contact the owner.');
  if (db.prepare("SELECT COUNT(*) n FROM orders WHERE admin_id=? AND chat_jid=? AND status IN ('pending','review') AND created>?").get(c.admin.id, c.from, Date.now() - 86400000).n >= 3) {
    return c.reply(`You already have 3 pending orders. Please complete or check them first (${c.prefix}myorders).`);
  }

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

function parseTargetAndAmount(c) {
  const mentioned = c.mentioned?.[0] || '';
  let phone = '';
  let amountArgIdx = 1;
  if (mentioned && String(c.args[0] || '').startsWith('@')) {
    phone = D.normPhone(mentioned);
  } else {
    phone = D.normPhone(c.args[0]);
  }
  const amount = Number(c.args[amountArgIdx]);
  const note = c.args.slice(amountArgIdx + 1).join(' ').trim();
  return { phone, amount, note };
}

cmd({ name: 'addbal', alias: ['addpay', 'addcredit', 'topup'], category: ST, owner: true, cooldownMs: 200, desc: 'Add payment balance to a phone: .addbal <number> <amount> [note]', run: async c => {
  const { phone, amount, note } = parseTargetAndAmount(c);
  if (!phone || !Number.isFinite(amount) || amount <= 0) {
    return c.reply(`Usage: *${c.prefix}addbal 923001234567 10* [optional note]\nOr mention a user: *${c.prefix}addbal @user 10*`);
  }
  const res = D.adjustCustomerBalance({
    adminId: c.admin.id,
    phone,
    amount,
    mode: 'add',
    note: note || 'WhatsApp admin top-up',
    actor: '@' + (c.admin.username || 'owner'),
  });
  if (res.error) return c.reply('❌ ' + res.error);
  await c.reply(
    `✅ *Balance Added!*\n` +
    `📱 Account: *+${res.account.phone}*${res.created ? ' _(New Account Created)_' : ''}\n` +
    `➕ Credited: *+${config.money(amount)}*\n` +
    `💰 New Balance: *${config.money(res.account.balance)}*\n` +
    `🆔 Ref: \`${res.txn.id}\``
  );
  const targetJid = res.account.phone + '@s.whatsapp.net';
  if (targetJid !== c.from) {
    await pay.send(c.admin, targetJid,
      `💳 *Payment Added to Your Account!*\n` +
      `━━━━━━━━━━━━━━━━━━\n` +
      `📱 Account: *+${res.account.phone}*\n` +
      `➕ Added: *+${config.money(amount)}*\n` +
      `💰 *Current Balance: ${config.money(res.account.balance)}*\n` +
      `🆔 Ref: \`${res.txn.id}\`\n\n` +
      `Use *${c.prefix}buy* in private chat to select a tool and purchase instantly.`
    ).catch(() => {});
  }
}});

cmd({ name: 'subbal', alias: ['deduct', 'cutbal'], category: ST, owner: true, cooldownMs: 200, desc: 'Deduct payment balance from a phone: .subbal <number> <amount> [note]', run: async c => {
  const { phone, amount, note } = parseTargetAndAmount(c);
  if (!phone || !Number.isFinite(amount) || amount <= 0) {
    return c.reply(`Usage: *${c.prefix}subbal 923001234567 5* [optional note]`);
  }
  const res = D.adjustCustomerBalance({
    adminId: c.admin.id,
    phone,
    amount,
    mode: 'deduct',
    note: note || 'WhatsApp admin deduction',
    actor: '@' + (c.admin.username || 'owner'),
  });
  if (res.error) return c.reply('❌ ' + res.error);
  await c.reply(
    `✅ *Balance Deducted!*\n` +
    `📱 Account: *+${res.account.phone}*\n` +
    `➖ Deducted: *-${config.money(amount)}*\n` +
    `💰 New Balance: *${config.money(res.account.balance)}*\n` +
    `🆔 Ref: \`${res.txn.id}\``
  );
}});

cmd({ name: 'addfile', alias: ['addpaidfile', 'addfilelink'], category: ST, owner: true, cooldownMs: 200, desc: 'Quick App command to add a paid file link: .addfile Title | URL | Price/Group | [Pass]', run: c => {
  const groups = D.listPriceGroups(c.admin.id);
  const raw = String(c.rawBody || '').trim();
  if (!raw) {
    const grpLines = groups.length
      ? groups.map((g, i) => `  *${i + 1}.* ${g.name} — *${config.money(g.price)}*`).join('\n')
      : '  _No preset price groups yet (enter numeric price directly or create groups in Tools -> Add File Links)_';
    return c.reply(
      `📱 *Add Paid File Link App*\n\n` +
      `🏷 *Saved Price Groups:*\n${grpLines}\n\n` +
      `Send in one line:\n` +
      `*${c.prefix}addfile Title | Download URL | Price or Group# | [Password]*\n\n` +
      `Example:\n` +
      `${c.prefix}addfile Samsung A12 FRP | https://www.mediafire.com/file/... | ${groups.length ? '1' : '2.00'} | pass123`
    );
  }
  const parts = raw.split('|').map(s => s.trim());
  const title = parts[0] || '';
  const url = parts[1] || '';
  const priceArg = parts[2] || '';
  const filePass = parts[3] || '';
  if (!title || !/^https?:\/\/\S+/i.test(url)) {
    return c.reply(`Usage: *${c.prefix}addfile File Name | https://link | PriceOrGroup# | [Optional Password]*`);
  }
  let price = 0, groupId = 0, groupLabel = '';
  const idxNum = Math.floor(+priceArg);
  if (idxNum >= 1 && idxNum <= groups.length && !priceArg.includes('.')) {
    const grp = groups[idxNum - 1];
    price = grp.price; groupId = grp.id; groupLabel = ` (${grp.name})`;
  } else {
    const byName = groups.find(g => g.name.toLowerCase() === priceArg.toLowerCase());
    if (byName) { price = byName.price; groupId = byName.id; groupLabel = ` (${byName.name})`; }
    else price = D.roundMoney(priceArg);
  }
  if (!(price > 0)) {
    return c.reply(`❌ Invalid price/group "${priceArg}". Specify a positive price (e.g. 2.5) or Price Group number (1-${groups.length}).`);
  }
  const info = db.prepare(
    "INSERT INTO products(admin_id,name,description,price,days,hours,item_type,file_url,file_password,price_group_id) VALUES(?,?,?,?,0,0,'file',?,?,?)"
  ).run(c.admin.id, title.slice(0, 80), '', price, url.slice(0, 1000), filePass.slice(0, 100), groupId);
  c.reply(
    `✅ *Paid File Added (#${info.lastInsertRowid})*\n` +
    `📁 ${title}\n💵 Price: *${config.money(price)}*${groupLabel}\n🔗 ${url}` +
    (filePass ? `\n🔑 Pass: \`${filePass}\`` : '') +
    `\n\nCustomers can buy it via *${c.prefix}files* or *${c.prefix}buy* and price will auto-deduct from their wallet.`
  );
}});

cmd({ name: 'wallets', alias: ['accounts', 'balances', 'customers'], category: ST, owner: true, cooldownMs: 800, desc: 'List customer phone accounts & balances', run: c => {
  const q = c.args.join(' ').trim();
  const rows = D.listCustomerAccounts(c.admin.id, { q, limit: 200 });
  if (!rows.length) {
    return c.reply(`No customer phone accounts found yet.\nCustomers are created automatically when they message the bot, or add one with *${c.prefix}addbal 923001234567 10*`);
  }
  const totalBal = rows.reduce((s, r) => s + (Number(r.balance) || 0), 0);
  const shown = rows.slice(0, 25);
  c.reply(
    `👥 *Customer Accounts (${rows.length})*\n` +
    `💰 Total Balance Held: *${config.money(totalBal)}*\n\n` +
    shown.map((r, i) =>
      `${i + 1}. *+${r.phone}*${r.label ? ` (${r.label})` : ''} ${r.active ? '✅' : '⛔'}\n   💰 *${config.money(r.balance)}* · 🛒 ${r.orders_count || 0} orders`
    ).join('\n') +
    (rows.length > 25 ? `\n\n_Showing top 25 of ${rows.length}. Filter with ${c.prefix}wallets <digits>_` : '') +
    `\n\nTop-up: *${c.prefix}addbal <number> <amount>*`
  );
}});
