// .service: list supplier services and register a serial / IMEI.
// The bot owner orders with their API or admin credit; customers pay from their wallet balance.
const { cmd } = require('../lib/commands');
const supplier = require('../lib/supplier');
const credits = require('../lib/credits');
const D = require('../lib/db');
const config = require('../config');

const TTL = 180000;
const privateOnly = c => c.isGroup || c.from.endsWith('@newsletter');

function customer(c) {
  const phone = c.customerAcc?.phone || c.customerPhone || D.normPhone(c.senderAlt) || D.normPhone(c.from);
  if (!phone) return null;
  return D.getCustomerAccount(c.admin.id, phone)
    || D.ensureCustomerAccount(c.admin.id, { phone, lid: c.customerLid || '', label: c.m?.pushName || '' })?.account || null;
}

cmd({ name: 'service', alias: ['services'], category: 'store', noCooldown: true, desc: 'Register a serial / IMEI from your balance', run: async c => {
  if (privateOnly(c)) return c.reply(`Use ${c.prefix}service in a private chat.`);
  const acc = c.isOwner ? null : customer(c);
  if (!c.isOwner && (!acc || !acc.active)) return c.reply('❌ Your account is not available. Please contact the admin.');
  const src = credits.source(c.admin);
  const price = s => {
    if (acc && credits.freeRule(c.admin, s.id, acc.phone)) return 'FREE';
    if (acc) { const v = credits.retailOf(c.admin, s.id, acc.phone); return v ? config.money(v) : ''; }
    const own = src?.shared ? credits.money(credits.priceOf(s)) : s.credit;
    return own ? `${own} credit` : '';
  };
  const services = (src?.cfg.allowed || []).filter(s => !acc || price(s));
  const balance = () => {
    if (acc) return `\n💰 Balance: *${config.money(D.getCustomerAccount(c.admin.id, acc.phone)?.balance || 0)}*`;
    return src?.shared ? `\n💰 Balance: *${credits.money(credits.access(c.admin.id).balance)} credit*` : '';
  };

  c.session.snCtx ||= new Map();
  const key = `${c.from}:${c.num(c.sender)}`;
  c.session.buyCtx?.delete(key);
  c.session.learnCtx?.delete(key);
  const input = (c.rawBody || '').trim();
  let ctx = c.session.snCtx.get(key);
  if (ctx && Date.now() - ctx.ts > TTL) ctx = null;
  const save = data => {
    c.session.snCtx.set(key, { ...data, ts: Date.now() });
    while (c.session.snCtx.size > 500) c.session.snCtx.delete(c.session.snCtx.keys().next().value);
  };

  if (/^(0|cancel)$/i.test(input)) {
    c.session.snCtx.delete(key);
    return c.reply('❌ Cancelled.');
  }
  if (!input || !ctx) {
    if (!services.length) return c.reply(acc ? 'ℹ️ No service is allowed for your number yet. Please contact the admin.' : 'ℹ️ No service available. Connect your API in Panel → API Services, or ask the admin for access.');
    save({ step: 'service', services });
    return c.reply('🧾 *Select a service* (reply with the number)\n\n' +
      services.map((s, i) => `*${i + 1}.* ${s.name}${price(s) ? ` (${price(s)})` : ''}`).join('\n') + `\n${balance()}\n0 = cancel`);
  }
  if (ctx.step === 'service') {
    const service = /^\d+$/.test(input) && ctx.services[+input - 1];
    if (!service) return c.reply(`Reply with a number from 1 to ${ctx.services.length}, or 0 to cancel.`);
    save({ step: 'serial', service, price: price(service) });
    return c.reply(`✅ *${service.name}*${price(service) ? `\nPrice: *${price(service)}*` : ''}${balance()}\n\nPaste the serial number or IMEI. The order is placed *immediately*.\n0 = cancel`);
  }
  const serial = supplier.cleanSerial(input);
  if (!serial) return c.reply('⚠️ That serial / IMEI does not look right. Paste it again, or 0 to cancel.');

  c.session.snCtx.delete(key); // removed before the call so a repeated message cannot order twice
  const now = services.find(s => s.id === ctx.service.id);
  if (!now || price(now) !== ctx.price) return c.reply(`⚠️ The service or its price changed. Start again with ${c.prefix}service`);
  await c.reply(`⏳ Registering *${serial}* on *${now.name}*…`);
  try {
    const r = await credits.order(c.admin, now.id, serial, acc?.phone || '');
    const state = { 0: 'Pending', 1: 'In process', 3: acc ? 'Rejected (balance refunded)' : 'Rejected', 4: 'Success (registered)' }[r.state] || 'Could not verify yet';
    return c.reply(`📨 *Order sent*\n\nReference: *${r.reference}*\nStatus: *${state}*${balance()}\n\nCheck again: ${c.prefix}servicestatus ${r.reference}`);
  } catch (e) {
    console.error('[service]', e.message);
    // Customers never see supplier replies or the owner's credit.
    if (e.rejected) return c.reply(`❌ Order not placed: ${!acc || e.safe ? e.message : 'the service rejected it or is unavailable. Your balance was not charged.'}`);
    return c.reply(`⚠️ No clear answer yet. The order may or may not exist. Contact the admin before trying again.${acc ? '' : `\n(${e.message})`}`);
  }
}});

cmd({ name: 'servicestatus', category: 'store', desc: 'Check your order by reference', run: async c => {
  if (privateOnly(c)) return c.reply(`Use ${c.prefix}servicestatus in a private chat.`);
  const ref = (c.args[0] || '').trim();
  if (!ref) return c.reply(`Example: ${c.prefix}servicestatus 12345`);
  const acc = c.isOwner ? null : customer(c);
  if (!c.isOwner && !acc) return c.reply('❌ Your account is not available.');
  let r;
  try { r = await credits.status(c.admin, ref, acc?.phone || ''); }
  catch (e) { return c.reply(`❌ ${/No order of yours/.test(e.message) || !acc ? e.message : 'Could not check right now. Try again later.'}`); }
  const label = { 0: 'Pending', 1: 'In process', 3: 'Rejected', 4: 'Success' }[r.STATUS] || 'Unknown';
  const note = String(r.CODE || r.MESSAGE || '').replace(/<[^>]+>/g, ' ').slice(0, 500);
  return c.reply(`📦 Order *${ref}*: *${label}*${note ? `\n${note}` : ''}`);
}});
