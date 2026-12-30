// .service: list supplier services and register a serial / IMEI. Orders spend real credit.
const { cmd } = require('../lib/commands');
const supplier = require('../lib/supplier');
const credits = require('../lib/credits');

const TTL = 180000;
const privateOnly = c => c.isGroup || c.from.endsWith('@newsletter');

cmd({ name: 'service', alias: ['services'], category: 'tools', owner: true, noCooldown: true, desc: 'List services and register a serial / IMEI', run: async c => {
  if (privateOnly(c)) return c.reply(`Use ${c.prefix}service in a private chat.`);
  const src = credits.source(c.admin);
  const services = src?.cfg.allowed || [];
  c.session.snCtx ||= new Map();
  const key = `${c.from}:${c.num(c.sender)}`;
  const input = (c.rawBody || '').trim();
  let ctx = c.session.snCtx.get(key);
  if (ctx && Date.now() - ctx.ts > TTL) ctx = null;
  const save = data => c.session.snCtx.set(key, { ...data, ts: Date.now() });
  const price = s => src?.shared ? credits.money(credits.priceOf(s)) : s.credit;
  const balance = () => src?.shared ? `\n💰 Balance: *${credits.money(credits.access(c.admin.id).balance)}*` : '';

  if (/^(0|cancel)$/i.test(input)) {
    c.session.snCtx.delete(key);
    return c.reply('❌ Cancelled.');
  }
  if (!input || !ctx) {
    if (!services.length) return c.reply('ℹ️ No service available. Connect your API in Panel → API Services, or ask the admin for access.');
    save({ step: 'service', services });
    return c.reply('🧾 *Select a service* (reply with the number)\n\n' +
      services.map((s, i) => `*${i + 1}.* ${s.name}${price(s) ? ` (${price(s)} credit)` : ''}`).join('\n') + `\n${balance()}\n0 = cancel`);
  }
  if (ctx.step === 'service') {
    const service = /^\d+$/.test(input) && ctx.services[+input - 1];
    if (!service) return c.reply(`Reply with a number from 1 to ${ctx.services.length}, or 0 to cancel.`);
    save({ step: 'serial', service });
    return c.reply(`✅ *${service.name}*\n\nNow paste the serial number or IMEI.`);
  }
  if (ctx.step === 'serial') {
    const serial = supplier.cleanSerial(input);
    if (!serial) return c.reply('⚠️ That serial / IMEI does not look right. Paste it again, or 0 to cancel.');
    const service = services.find(s => s.id === ctx.service.id);
    if (!service) { c.session.snCtx.delete(key); return c.reply('⚠️ This service is no longer allowed.'); }
    save({ step: 'confirm', service, serial, price: price(service) });
    return c.reply(`Please check:\n\nService: *${service.name}*\nSerial: *${serial}*${price(service) ? `\nCost: *${price(service)} credit*` : ''}${balance()}\n\nReply *YES* to place the order, or 0 to cancel.`);
  }
  if (!/^yes$/i.test(input)) return c.reply('Reply *YES* to place the order, or 0 to cancel.');

  c.session.snCtx.delete(key); // removed before the call so a second YES cannot order twice
  const now = services.find(s => s.id === ctx.service.id);
  if (!now || price(now) !== ctx.price) return c.reply(`⚠️ The service or its price changed. Start again with ${c.prefix}service`);
  try {
    const r = await credits.order(c.admin, ctx.service.id, ctx.serial);
    return c.reply(`🎉 *Order placed*\n\n${r.message}\nReference: *${r.reference || '-'}*${balance()}\n\nCheck status: ${c.prefix}servicestatus ${r.reference}`);
  } catch (e) {
    if (e.rejected) return c.reply(`❌ Order not placed: ${e.message}`);
    return c.reply(`⚠️ No clear answer from the supplier (${e.message}). The order may or may not exist. Contact the admin before trying again.`);
  }
}});

cmd({ name: 'servicestatus', category: 'tools', owner: true, desc: 'Check your order by reference', run: async c => {
  if (privateOnly(c)) return c.reply(`Use ${c.prefix}servicestatus in a private chat.`);
  const ref = (c.args[0] || '').trim();
  if (!ref) return c.reply(`Example: ${c.prefix}servicestatus 12345`);
  const r = await credits.status(c.admin, ref);
  const label = { 0: 'Pending', 1: 'In process', 3: 'Rejected', 4: 'Success' }[r.STATUS] || r.STATUS || 'Unknown';
  const note = String(r.CODE || r.MESSAGE || '').replace(/<[^>]+>/g, ' ').slice(0, 500);
  return c.reply(`📦 Order *${ref}*: *${label}*${note ? `\n${note}` : ''}`);
}});
