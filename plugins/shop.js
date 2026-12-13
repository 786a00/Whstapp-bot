// Repair-shop helpers: price list, shop info, repair tickets.
const { cmd } = require('../lib/commands');
const S = 'shop';

cmd({ name: 'setprices', category: S, owner: true, desc: 'Save the price list', run: c => {
  if (!c.q) return c.reply(`${c.prefix}setprices\niPhone 13 screen: $120\nBattery: $45 ...`);
  c.settings.prices = c.text.slice(c.prefix.length + 9).trim(); c.save(); c.reply('✅ Price list saved.');
}});
cmd({ name: 'prices', alias: ['price'], category: S, owner: true, desc: 'Price list', run: c => c.reply(c.settings.prices ? '💰 *Price List*\n\n' + c.settings.prices : 'The price list has not been set yet.') });
cmd({ name: 'setshop', category: S, owner: true, desc: 'Save shop info/timing', run: c => {
  if (!c.q) return c.reply(`${c.prefix}setshop\nShop: ...\nTiming: 10am-9pm\nAddress: ...`);
  c.settings.shop = c.text.slice(c.prefix.length + 8).trim(); c.save(); c.reply('✅ Shop info saved.');
}});
cmd({ name: 'shop', alias: ['location', 'timing'], category: S, owner: true, desc: 'Shop info', run: c => c.reply(c.settings.shop ? '🏪 ' + c.settings.shop : 'Shop info has not been set yet.') });

const label = { received: '📥 Received', repairing: '🔧 Repairing', waiting: '⏳ Waiting for part', ready: '✅ Ready', delivered: '📦 Delivered' };
cmd({ name: 'addrepair', category: S, owner: true, desc: 'name | number | device | issue | price', run: c => {
  const [name, phone, device, issue, price] = c.q.split('|').map(s => s.trim());
  if (!name || !device) return c.reply(`${c.prefix}addrepair Alex | 15551234567 | iPhone 13 | screen | $120`);
  const r = c.settings.repairs, id = 'R' + String((r.length ? +r[r.length - 1].id.slice(1) : 0) + 1).padStart(3, '0');
  r.push({ id, name, phone: (phone || '').replace(/\D/g, ''), device, issue: issue || '', price: price || '', status: 'received', date: new Date().toISOString().slice(0, 10) });
  c.save(); c.reply(`✅ Ticket *${id}* created.\n${name} — ${device}\nThe customer can check the status with ${c.prefix}repair ${id}.`);
}});
cmd({ name: 'repair', category: S, owner: true, desc: 'Repair status (ticket ID)', run: c => {
  const r = c.settings.repairs.find(x => x.id === (c.args[0] || '').toUpperCase());
  if (!r) return c.reply(`Ticket not found. Example: ${c.prefix}repair R001`);
  c.reply(`🔧 *${r.id}*\nDevice: ${r.device}\nStatus: ${label[r.status]}\n${r.note ? 'Note: ' + r.note : ''}`.trim());
}});
cmd({ name: 'repairs', category: S, owner: true, desc: 'Open repairs', run: c => {
  const open = c.settings.repairs.filter(r => r.status !== 'delivered');
  c.reply(open.length ? open.map(r => `*${r.id}* ${r.name} — ${r.device} (${label[r.status]})`).join('\n') : 'No open repairs.');
}});
cmd({ name: 'updaterepair', category: S, owner: true, desc: 'ID | status | note', run: async c => {
  const [id, st, note] = c.q.split('|').map(s => s.trim());
  const r = c.settings.repairs.find(x => x.id === (id || '').toUpperCase());
  if (!r || !label[(st || '').toLowerCase()]) return c.reply(`${c.prefix}updaterepair R001 | ready | Come and collect it\nStatus: ${Object.keys(label).join(', ')}`);
  r.status = st.toLowerCase(); if (note) r.note = note; c.save();
  let t = `✅ ${r.id} → ${label[r.status]}`;
  if (r.phone) {   // tell your customer
    const msg = `Hello ${r.name}, the status of your ${r.device}: ${label[r.status]}${note ? '\n' + note : ''}`;
    await c.sock.sendMessage(r.phone + '@s.whatsapp.net', { text: msg }).then(() => t += '\n📨 Customer has been notified.').catch(() => t += '\n(Could not message the customer)');
  }
  c.reply(t);
}});
cmd({ name: 'delrepair', category: S, owner: true, desc: 'Delete a ticket', run: c => {
  const i = c.settings.repairs.findIndex(x => x.id === (c.args[0] || '').toUpperCase());
  if (i < 0) return c.reply('Ticket not found.');
  c.settings.repairs.splice(i, 1); c.save(); c.reply('🗑 Deleted.');
}});
