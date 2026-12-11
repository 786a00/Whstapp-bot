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
  c.clearGroupMeta();
  await c.sock.sendMessage(c.from, { text: `${done} @${c.num(t)}`, mentions: [t] }, { quoted: c.m });
}});
act('kick', 'remove', 'Member nikaalo', '👢 Removed:');
act('add', 'add', 'Number add karo', '➕ Added:');
act('promote', 'promote', 'Admin banao', '⬆️ Promoted:');
act('demote', 'demote', 'Admin hatao', '⬇️ Demoted:');

cmd({ name: 'kickall', category: G, group: true, owner: true, botAdmin: true, desc: 'Group ke saare members remove karo', run: async c => {
  const meta = await c.meta();
  const botNums = new Set([c.num(c.sock.user?.id), c.num(c.sock.user?.lid)].filter(Boolean));
  const senderNums = new Set([c.num(c.sender), c.num(c.senderAlt)].filter(Boolean));

  const targets = [];
  for (const p of meta.participants) {
    const pNums = [p.id, p.phoneNumber, p.lid].filter(Boolean).map(c.num);
    const isBot = pNums.some(n => botNums.has(n));
    const isSender = pNums.some(n => senderNums.has(n));
    const isCreator = p.admin === 'superadmin' || p.isSuperAdmin;
    if (isBot || isSender || isCreator) continue;
    targets.push(p.id);
  }

  if (!targets.length) return c.reply('ℹ️ Group mein remove karne ke liye koi member nahi hai.');

  await c.react('🐍');
  let removed = 0, failed = 0;

  for (let i = 0; i < targets.length; i += 5) {
    const batch = targets.slice(i, i + 5);
    try {
      const res = await c.sock.groupParticipantsUpdate(c.from, batch, 'remove');
      if (Array.isArray(res) && res.length) {
        for (const item of res) {
          if (!item?.status || String(item.status) === '200') removed++;
          else failed++;
        }
      } else {
        removed += batch.length;
      }
    } catch {
      for (const jid of batch) {
        try {
          const r = await c.sock.groupParticipantsUpdate(c.from, [jid], 'remove');
          if (!r?.[0]?.status || String(r[0].status) === '200') removed++;
          else failed++;
        } catch {
          failed++;
        }
      }
    }
    if (i + 5 < targets.length) await new Promise(r => setTimeout(r, 700));
  }

  c.clearGroupMeta();
  const doneEmoji = c.settings.react && c.settings.react !== 'off' ? c.settings.react : '✅';
  await c.react(doneEmoji);
  await c.reply(`🧹 *Kickall Complete*\n✅ Removed: *${removed}*${failed ? `\n⚠️ Failed/Skipped: *${failed}*` : ''}`);
}});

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

cmd({ name: 'antilink', category: G, group: true, admin: true, desc: 'Group link auto-remove on/off', run: async c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['on', 'off'].includes(v)) {
    const active = (c.settings.guard?.enabled !== false && !c.settings.guard?.exempt?.[c.from] && c.settings.guard?.links !== false) || c.settings.antilink[c.from] === true;
    return c.reply(`${c.prefix}antilink on  ya  ${c.prefix}antilink off\nAbhi: ${active ? 'ON' : 'OFF'}`);
  }
  c.settings.antilink[c.from] = v === 'on';
  c.settings.guard.exempt ||= {};
  if (v === 'on') delete c.settings.guard.exempt[c.from];
  else c.settings.guard.exempt[c.from] = true;
  c.save();
  c.reply(`🔗 Anti-link: *${v.toUpperCase()}*`);
}});

cmd({ name: 'guard', alias: ['autoguard', 'antispam'], category: G, owner: true, desc: 'Auto-remove links, channels, IMEI/patch/plugin spam', run: async c => {
  const g = c.settings.guard;
  const sub = (c.args[0] || '').toLowerCase();
  const arg2 = (c.args[1] || '').toLowerCase();
  const rest = c.args.slice(1).join(' ').trim().toLowerCase();

  if (sub === 'on' || sub === 'off') {
    if (!c.isGroup) return c.reply(`Global toggle ke liye: ${c.prefix}guard global on|off`);
    g.exempt ||= {};
    if (sub === 'on') { delete g.exempt[c.from]; c.settings.antilink[c.from] = true; }
    else { g.exempt[c.from] = true; c.settings.antilink[c.from] = false; }
    c.save();
    return c.reply(`🛡️ Is group ke liye Auto-Guard: *${sub.toUpperCase()}*`);
  }
  if (sub === 'global' && ['on', 'off'].includes(arg2)) {
    g.enabled = arg2 === 'on'; c.save();
    return c.reply(`🛡️ Global Auto-Guard (sab groups): *${arg2.toUpperCase()}*`);
  }
  if (sub === 'links' && ['on', 'off'].includes(arg2)) {
    g.links = arg2 === 'on'; c.save();
    return c.reply(`🔗 Link / Channel blocking: *${arg2.toUpperCase()}*`);
  }
  if (sub === 'add' && rest) {
    if (!g.keywords.includes(rest)) g.keywords.push(rest);
    c.save();
    return c.reply(`✅ Blocked keyword added: *${rest}*`);
  }
  if (sub === 'del' && rest) {
    g.keywords = g.keywords.filter(k => k !== rest);
    c.save();
    return c.reply(`🗑 Keyword removed: *${rest}*`);
  }
  const groupOn = c.isGroup ? (!g.exempt?.[c.from] && g.enabled !== false) : g.enabled !== false;
  c.reply(
    `🛡️ *Auto-Guard Status*\n` +
    `Global: *${g.enabled !== false ? 'ON' : 'OFF'}*${c.isGroup ? ` | This group: *${groupOn ? 'ON' : 'OFF'}*` : ''}\n` +
    `Links/Channels: *${g.links !== false ? 'ON' : 'OFF'}*\n` +
    `Keywords: ${g.keywords.length ? g.keywords.map(k => `\`${k}\``).join(', ') : 'none'}\n\n` +
    `Commands:\n` +
    `• ${c.prefix}guard on | off _(is group ke liye)_\n` +
    `• ${c.prefix}guard global on | off\n` +
    `• ${c.prefix}guard links on | off\n` +
    `• ${c.prefix}guard add <word>\n` +
    `• ${c.prefix}guard del <word>`
  );
}});

cmd({ name: 'welcome', category: G, group: true, admin: true, desc: '👋 Welcome/Goodbye on/off', run: async c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['on', 'off'].includes(v)) return c.reply(`${c.prefix}welcome on  ya  ${c.prefix}welcome off\nAbhi: ${c.settings.welcome[c.from] ? 'ON' : 'OFF'}`);
  c.settings.welcome[c.from] = v === 'on'; c.save();
  c.reply(`👋 Welcome/Goodbye: *${v.toUpperCase()}*`);
}});

cmd({ name: 'leave', category: G, group: true, owner: true, desc: 'Bot group chhode', run: async c => { await c.reply('👋 Bye!'); await c.sock.groupLeave(c.from); } });
