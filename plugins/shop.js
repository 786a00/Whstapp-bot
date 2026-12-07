// Repair-shop helpers: price list, shop info, repair tickets.
const { cmd } = require('../lib/commands');
const S = 'shop';

cmd({ name: 'setprices', category: S, owner: true, desc: 'Price list save karo', run: c => {
  if (!c.q) return c.reply(`${c.prefix}setprices\niPhone 11 screen: 8000\nBattery: 3500 ...`);
  c.settings.prices = c.text.slice(c.prefix.length + 9).trim(); c.save(); c.reply('✅ Price list save ho gayi.');
}});
cmd({ name: 'prices', alias: ['price'], category: S, desc: 'Price list', run: c => c.reply(c.settings.prices ? '💰 *Price List*\n\n' + c.settings.prices : 'Price list abhi set nahi.') });
cmd({ name: 'setshop', category: S, owner: true, desc: 'Shop info/timing save karo', run: c => {
  if (!c.q) return c.reply(`${c.prefix}setshop\nShop: ...\nTiming: 10am-9pm\nAddress: ...`);
  c.settings.shop = c.text.slice(c.prefix.length + 8).trim(); c.save(); c.reply('✅ Shop info save ho gayi.');
}});
cmd({ name: 'shop', alias: ['location', 'timing'], category: S, desc: 'Shop info', run: c => c.reply(c.settings.shop ? '🏪 ' + c.settings.shop : 'Shop info abhi set nahi.') });

const label = { received: '📥 Received', repairing: '🔧 Repairing', waiting: '⏳ Waiting for part', ready: '✅ Ready', delivered: '📦 Delivered' };
cmd({ name: 'addrepair', category: S, owner: true, desc: 'naam | number | device | masla | rate', run: c => {
  const [name, phone, device, issue, price] = c.q.split('|').map(s => s.trim());
  if (!name || !device) return c.reply(`${c.prefix}addrepair Ali | 923001234567 | iPhone 11 | screen | 8000`);
  const r = c.settings.repairs, id = 'R' + String((r.length ? +r[r.length - 1].id.slice(1) : 0) + 1).padStart(3, '0');
  r.push({ id, name, phone: (phone || '').replace(/\D/g, ''), device, issue: issue || '', price: price || '', status: 'received', date: new Date().toISOString().slice(0, 10) });
  c.save(); c.reply(`✅ Ticket *${id}* ban gaya.\n${name} — ${device}\nCustomer ${c.prefix}repair ${id} se status dekh sakta hai.`);
}});
cmd({ name: 'repair', category: S, desc: 'Repair status (ticket ID)', run: c => {
  const r = c.settings.repairs.find(x => x.id === (c.args[0] || '').toUpperCase());
  if (!r) return c.reply(`Ticket nahi mila. Misal: ${c.prefix}repair R001`);
  c.reply(`🔧 *${r.id}*\nDevice: ${r.device}\nStatus: ${label[r.status]}\n${r.note ? 'Note: ' + r.note : ''}`.trim());
}});
cmd({ name: 'repairs', category: S, owner: true, desc: 'Khule hue repairs', run: c => {
  const open = c.settings.repairs.filter(r => r.status !== 'delivered');
  c.reply(open.length ? open.map(r => `*${r.id}* ${r.name} — ${r.device} (${label[r.status]})`).join('\n') : 'Koi khula repair nahi.');
}});
cmd({ name: 'updaterepair', category: S, owner: true, desc: 'ID | status | note', run: async c => {
  const [id, st, note] = c.q.split('|').map(s => s.trim());
  const r = c.settings.repairs.find(x => x.id === (id || '').toUpperCase());
  if (!r || !label[(st || '').toLowerCase()]) return c.reply(`${c.prefix}updaterepair R001 | ready | Aa kar le jaayein\nStatus: ${Object.keys(label).join(', ')}`);
  r.status = st.toLowerCase(); if (note) r.note = note; c.save();
  let t = `✅ ${r.id} → ${label[r.status]}`;
  if (r.phone) {   // tell your customer
    const msg = `Assalam o Alaikum ${r.name}, aap ke ${r.device} ka status: ${label[r.status]}${note ? '\n' + note : ''}`;
    await c.sock.sendMessage(r.phone + '@s.whatsapp.net', { text: msg }).then(() => t += '\n📨 Customer ko message bhej diya.').catch(() => t += '\n(Customer ko message nahi ja saka)');
  }
  c.reply(t);
}});
cmd({ name: 'delrepair', category: S, owner: true, desc: 'Ticket hatao', run: c => {
  const i = c.settings.repairs.findIndex(x => x.id === (c.args[0] || '').toUpperCase());
  if (i < 0) return c.reply('Ticket nahi mila.');
  c.settings.repairs.splice(i, 1); c.save(); c.reply('🗑 Deleted.');
}});
