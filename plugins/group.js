const { cmd } = require('../lib/commands');
const G = 'group';

cmd({ name: 'tagall', alias: ['everyone'], category: G, group: true, admin: true, desc: 'Sab ko mention', run: async c => {
  const m = await c.meta(), ids = m.participants.map(p => p.id);
  await c.sock.sendMessage(c.from, { text: `📢 *${c.q || 'Attention!'}*\n\n` + ids.map(i => '@' + c.num(i)).join('\n'), mentions: ids }, { quoted: c.m });
}});
cmd({ name: 'hidetag', category: G, group: true, admin: true, desc: 'Chupke se sab ko notify', run: async c => {
  const m = await c.meta();
  await c.sock.sendMessage(c.from, { text: c.q || '📢', mentions: m.participants.map(p => p.id) });
}});
const act = (name, action, desc, done) => cmd({ name, category: G, group: true, admin: true, botAdmin: true, desc, run: async c => {
  const t = c.target();
  if (!t) return c.reply(`Mention/reply karein ya number likhein.\nMisal: ${c.prefix}${name} @user`);
  const r = await c.sock.groupParticipantsUpdate(c.from, [t], action);
  if (r?.[0]?.status && String(r[0].status) !== '200') return c.reply('❌ Nahi ho saka (status ' + r[0].status + ')');
  await c.sock.sendMessage(c.from, { text: `${done} @${c.num(t)}`, mentions: [t] }, { quoted: c.m });
}});
act('kick', 'remove', 'Member nikaalo', '👢 Removed:');
act('add', 'add', 'Number add karo', '➕ Added:');
act('promote', 'promote', 'Admin banao', '⬆️ Promoted:');
act('demote', 'demote', 'Admin hatao', '⬇️ Demoted:');

cmd({ name: 'mute', category: G, group: true, admin: true, botAdmin: true, desc: 'Sirf admins likh sakein', run: async c => { await c.sock.groupSettingUpdate(c.from, 'announcement'); c.reply('🔇 Group muted.'); } });
cmd({ name: 'unmute', category: G, group: true, admin: true, botAdmin: true, desc: 'Sab likh sakein', run: async c => { await c.sock.groupSettingUpdate(c.from, 'not_announcement'); c.reply('🔊 Group open.'); } });
cmd({ name: 'link', category: G, group: true, admin: true, botAdmin: true, desc: 'Group link', run: async c => c.reply('https://chat.whatsapp.com/' + await c.sock.groupInviteCode(c.from)) });
cmd({ name: 'revoke', category: G, group: true, admin: true, botAdmin: true, desc: 'Link reset', run: async c => { await c.sock.groupRevokeInvite(c.from); c.reply('♻️ Link reset ho gaya.'); } });
cmd({ name: 'setname', category: G, group: true, admin: true, botAdmin: true, desc: 'Group ka naam', run: async c => { if (!c.q) return c.reply('Naam likhein.'); await c.sock.groupUpdateSubject(c.from, c.q); } });
cmd({ name: 'setdesc', category: G, group: true, admin: true, botAdmin: true, desc: 'Group description', run: async c => { if (!c.q) return c.reply('Text likhein.'); await c.sock.groupUpdateDescription(c.from, c.q); } });
cmd({ name: 'admins', category: G, group: true, desc: 'Admin list', run: async c => {
  const a = (await c.meta()).participants.filter(p => p.admin).map(p => p.id);
  await c.sock.sendMessage(c.from, { text: '👮 *Admins*\n' + a.map(i => '@' + c.num(i)).join('\n'), mentions: a }, { quoted: c.m });
}});
cmd({ name: 'groupinfo', alias: ['ginfo'], category: G, group: true, desc: 'Group ki maloomat', run: async c => {
  const m = await c.meta();
  c.reply(`*${m.subject}*\n👥 Members: ${m.participants.length}\n👮 Admins: ${m.participants.filter(p => p.admin).length}\n📝 ${m.desc || '-'}`);
}});
const toggle = (name, key, label) => cmd({ name, category: G, group: true, admin: true, desc: `${label} on/off`, run: async c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['on', 'off'].includes(v)) return c.reply(`${c.prefix}${name} on  ya  ${c.prefix}${name} off\nAbhi: ${c.settings[key][c.from] ? 'ON' : 'OFF'}`);
  c.settings[key][c.from] = v === 'on'; c.save();
  c.reply(`${label}: *${v.toUpperCase()}*`);
}});
toggle('antilink', 'antilink', '🔗 Anti-link (WhatsApp group links wale ko nikaalta hai, bot ka admin hona zaroori)');
toggle('welcome', 'welcome', '👋 Welcome/Goodbye');
cmd({ name: 'leave', category: G, group: true, owner: true, desc: 'Bot group chhode', run: async c => { await c.reply('👋 Bye!'); await c.sock.groupLeave(c.from); } });
