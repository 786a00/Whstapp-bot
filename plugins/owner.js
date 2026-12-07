const { cmd } = require('../lib/commands');
const sessions = require('../lib/session');
const O = 'owner';

cmd({ name: 'mode', category: O, owner: true, desc: 'public / private', run: c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['public', 'private'].includes(v)) return c.reply(`Abhi: *${c.settings.mode}*\n${c.prefix}mode public  |  ${c.prefix}mode private`);
  c.settings.mode = v; c.save(); c.reply(`Mode: *${v}*` + (v === 'private' ? '\n(ab sirf aap commands chala sakte hain)' : ''));
}});
cmd({ name: 'setprefix', category: O, owner: true, desc: 'Prefix badlo', run: c => {
  const p = c.args[0];
  if (!p || p.length > 3) return c.reply('1-3 character ka prefix likhein, e.g. ! ya #');
  c.settings.prefix = p; c.save(); c.reply(`Naya prefix: *${p}*`);
}});
cmd({ name: 'block', category: O, owner: true, desc: 'Number block', run: async c => { const t = c.target(); if (!t) return c.reply('Mention/reply/number do.'); await c.sock.updateBlockStatus(t, 'block'); c.reply('🚫 Blocked'); } });
cmd({ name: 'unblock', category: O, owner: true, desc: 'Number unblock', run: async c => { const t = c.target(); if (!t) return c.reply('Mention/reply/number do.'); await c.sock.updateBlockStatus(t, 'unblock'); c.reply('✅ Unblocked'); } });
cmd({ name: 'autoreply', category: O, owner: true, desc: 'Keyword auto-reply (private chats)', run: c => {
  const ar = c.settings.autoreply, [sub, ...rest] = c.args, body = rest.join(' ');
  if (sub === 'on' || sub === 'off') { ar.on = sub === 'on'; c.save(); return c.reply(`Auto-reply: *${sub.toUpperCase()}*`); }
  if (sub === 'add') {
    const [k, ...v] = body.split('|');
    if (!k?.trim() || !v.join('|').trim()) return c.reply(`${c.prefix}autoreply add price | Rates yeh hain...`);
    ar.rules.push({ k: k.trim().toLowerCase(), v: v.join('|').trim() }); c.save(); return c.reply('✅ Rule add ho gaya.');
  }
  if (sub === 'del') { const i = +rest[0] - 1; if (!ar.rules[i]) return c.reply('Galat number.'); ar.rules.splice(i, 1); c.save(); return c.reply('🗑 Deleted.'); }
  if (sub === 'list') return c.reply(ar.rules.length ? ar.rules.map((r, i) => `${i + 1}. *${r.k}* → ${r.v}`).join('\n') : 'Koi rule nahi.');
  c.reply(`*Auto-reply* (${ar.on ? 'ON' : 'OFF'})\n${c.prefix}autoreply on|off\n${c.prefix}autoreply add keyword | jawab\n${c.prefix}autoreply list\n${c.prefix}autoreply del 1`);
}});
cmd({ name: 'logout', category: O, owner: true, desc: 'Bot ko is WhatsApp se hatao', run: async c => {
  await c.reply('👋 Logout ho raha hai. Dobara connect karne ke liye website kholein.');
  setTimeout(() => sessions.logout(c.session.id), 1000);
}});
