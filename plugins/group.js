const { fetchPost, hasContent } = require('../lib/channel');
const { cmd } = require('../lib/commands');
const config = require('../config');
const { publishRules, broadcastQuoted } = require('../lib/rules');
const G = 'group';

async function stealthTagAll(c) {
  const m = await c.meta();
  const botNums = new Set([c.num(c.sock.user?.id), c.num(c.sock.user?.lid)].filter(Boolean));
  const ids = m.participants.map(p => p.id).filter(pid => pid && !botNums.has(c.num(pid)));
  const escP = c.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const stripTrail = t => String(t || '').replace(new RegExp(`\\n+\\s*${escP}(?:tagall|everyone|hidetag)\\s*$`, 'i'), '').trim();

  // Delete trigger command message so group members never see .tagall / .hidetag.
  await c.sock.sendMessage(c.from, { delete: c.m.key }).catch(() => {});
  await new Promise(r => setTimeout(r, 300 + Math.floor(Math.random() * 350)));

  const md = await c.media(['imageMessage', 'videoMessage', 'documentMessage']).catch(() => null);
  const body = (c.rawBody || '').trim();
  if (md) {
    const caption = body || stripTrail(md.caption);
    if (md.type === 'imageMessage') return c.sock.sendMessage(c.from, { image: md.buffer, ...(caption ? { caption } : {}), mentions: ids });
    if (md.type === 'videoMessage') return c.sock.sendMessage(c.from, { video: md.buffer, ...(caption ? { caption } : {}), mentions: ids });
    if (md.type === 'documentMessage') return c.sock.sendMessage(c.from, { document: md.buffer, mimetype: md.mime || 'application/octet-stream', fileName: md.fileName || 'file', ...(caption ? { caption } : {}), mentions: ids });
  }

  const text = body || stripTrail(c.quotedText()) || '\u200E';
  await c.sock.sendMessage(c.from, { text, mentions: ids });
}

cmd({ name: 'tagall', alias: ['everyone'], category: G, group: true, owner: true, noReact: true, desc: 'Silently mention everyone on your post (hides @tags, command & reaction)', run: stealthTagAll });

cmd({ name: 'hidetag', category: G, group: true, owner: true, noReact: true, desc: 'Silently mention everyone without visible @tags', run: stealthTagAll });

const act = (name, action, desc, done) => cmd({ name, category: G, group: true, owner: true, botAdmin: true, desc, run: async c => {
  const t = c.target();
  if (!t) return c.reply(`Mention/reply to a user or enter a number.\nExample: ${c.prefix}${name} @user`);
  const r = await c.sock.groupParticipantsUpdate(c.from, [t], action);
  if (r?.[0]?.status && String(r[0].status) !== '200') return c.reply('❌ Action failed (status ' + r[0].status + ')');
  c.clearGroupMeta();
  await c.sock.sendMessage(c.from, { text: `${done} @${c.num(t)}`, mentions: [t] }, { quoted: c.m });
}});
act('kick', 'remove', 'Remove a member', '👢 Removed:');
act('add', 'add', 'Add a number', '➕ Added:');
act('promote', 'promote', 'Make admin', '⬆️ Promoted:');
act('demote', 'demote', 'Remove admin', '⬇️ Demoted:');

cmd({ name: 'kickall', category: G, group: true, owner: true, botAdmin: true, desc: 'Remove all members from the group', run: async c => {
  if ((c.session?.restrictedUntil || 0) > Date.now()) {
    return c.reply('⏳ Account is in a WhatsApp restriction cooldown. Try again after it lifts.');
  }
  const lockKey = 'kickall:' + c.from;
  if (c.session?.locks?.has(lockKey)) {
    return c.reply('⏳ Kickall is already running in this group.');
  }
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

  if (!targets.length) return c.reply('ℹ️ There are no members to remove in this group.');

  c.session.locks ||= new Set();
  c.session.locks.add(lockKey);
  await c.react('🐍');
  let removed = 0, failed = 0, stoppedEarly = false;

  const isBanErr = (err, status) => {
    const code = String(status ?? err?.output?.statusCode ?? err?.statusCode ?? err?.data?.reason ?? '');
    return ['403', '429', '463'].includes(code) || /restricted|timelock|rate.?limit|forbidden/i.test(String(err?.message || ''));
  };

  try {
    for (let i = 0; i < targets.length; i += 5) {
      if (c.session.stale || c.session.state !== 'connected' || (c.session.restrictedUntil || 0) > Date.now()) {
        stoppedEarly = true;
        break;
      }
      const batch = targets.slice(i, i + 5);
      try {
        const res = await c.sock.groupParticipantsUpdate(c.from, batch, 'remove');
        if (Array.isArray(res) && res.length) {
          for (const item of res) {
            if (!item?.status || String(item.status) === '200') removed++;
            else {
              failed++;
              if (isBanErr(null, item.status)) stoppedEarly = true;
            }
          }
          if (stoppedEarly) break;
        } else {
          removed += batch.length;
        }
      } catch (err) {
        if (isBanErr(err)) {
          stoppedEarly = true;
          failed += batch.length;
          break;
        }
        for (const jid of batch) {
          try {
            const r = await c.sock.groupParticipantsUpdate(c.from, [jid], 'remove');
            if (!r?.[0]?.status || String(r[0].status) === '200') removed++;
            else {
              failed++;
              if (isBanErr(null, r?.[0]?.status)) { stoppedEarly = true; break; }
            }
          } catch (e2) {
            failed++;
            if (isBanErr(e2)) { stoppedEarly = true; break; }
          }
        }
        if (stoppedEarly) break;
      }
      if (i + 5 < targets.length) {
        await new Promise(r => setTimeout(r, 2000 + Math.floor(Math.random() * 1500)));
      }
    }
  } finally {
    const t = setTimeout(() => c.session?.locks?.delete(lockKey), 3000);
    if (typeof t.unref === 'function') t.unref();
  }

  c.clearGroupMeta();
  const doneEmoji = c.settings.react && c.settings.react !== 'off' ? c.settings.react : '✅';
  await c.react(doneEmoji);
  await c.reply(`🧹 *Kickall Complete*\n✅ Removed: *${removed}*${failed ? `\n⚠️ Failed/Skipped: *${failed}*` : ''}${stoppedEarly ? '\n🛑 Stopped early due to WhatsApp rate/restriction limit.' : ''}`);
}});

cmd({ name: 'mute', category: G, group: true, owner: true, botAdmin: true, desc: 'Only admins can send messages', run: async c => { await c.sock.groupSettingUpdate(c.from, 'announcement'); c.reply('🔇 Group muted.'); } });
cmd({ name: 'unmute', category: G, group: true, owner: true, botAdmin: true, desc: 'Everyone can send messages', run: async c => { await c.sock.groupSettingUpdate(c.from, 'not_announcement'); c.reply('🔊 Group open.'); } });
cmd({ name: 'link', category: G, group: true, owner: true, botAdmin: true, desc: 'Group link', run: async c => c.reply('https://chat.whatsapp.com/' + await c.sock.groupInviteCode(c.from)) });
cmd({ name: 'revoke', category: G, group: true, owner: true, botAdmin: true, desc: 'Reset group link', run: async c => { await c.sock.groupRevokeInvite(c.from); c.session?.inviteCache?.delete(c.from); c.reply('♻️ Group link has been reset.'); } });
cmd({ name: 'setname', category: G, group: true, owner: true, botAdmin: true, desc: 'Change group name', run: async c => { if (!c.q) return c.reply('Enter a name.'); await c.sock.groupUpdateSubject(c.from, c.q); } });
cmd({ name: 'setdesc', category: G, group: true, owner: true, botAdmin: true, desc: 'Group description', run: async c => { if (!c.q) return c.reply('Enter some text.'); await c.sock.groupUpdateDescription(c.from, c.q); } });

cmd({ name: 'admins', category: G, group: true, owner: true, desc: 'Admin list', run: async c => {
  const a = (await c.meta()).participants.filter(p => p.admin).map(p => p.id);
  await c.sock.sendMessage(c.from, { text: '👮 *Admins*\n' + a.map(i => '@' + c.num(i)).join('\n'), mentions: a }, { quoted: c.m });
}});

cmd({ name: 'groupinfo', alias: ['ginfo'], category: G, group: true, owner: true, desc: 'Group information', run: async c => {
  const m = await c.meta();
  c.reply(`*${m.subject}*\n👥 Members: ${m.participants.length}\n👮 Admins: ${m.participants.filter(p => p.admin).length}\n📝 ${m.desc || '-'}`);
}});

cmd({ name: 'antilink', category: G, group: true, owner: true, desc: 'WhatsApp group/channel link auto-delete on/off', run: async c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['on', 'off'].includes(v)) {
    const active = (c.settings.guard?.enabled !== false && !c.settings.guard?.exempt?.[c.from] && c.settings.guard?.links !== false) || c.settings.antilink[c.from] === true;
    return c.reply(`${c.prefix}antilink on  or  ${c.prefix}antilink off\nCurrent: ${active ? 'ON' : 'OFF'}`);
  }
  c.settings.antilink[c.from] = v === 'on';
  c.settings.guard.exempt ||= {};
  if (v === 'on') delete c.settings.guard.exempt[c.from];
  else c.settings.guard.exempt[c.from] = true;
  c.save();
  c.reply(`🔗 WhatsApp Group/Channel Anti-link: *${v.toUpperCase()}*`);
}});

cmd({ name: 'guard', alias: ['autoguard', 'antispam'], category: G, owner: true, desc: 'Auto-delete WA group/channel links & IMEI/patch/plugin posts & alert admin', run: async c => {
  const g = c.settings.guard;
  const sub = (c.args[0] || '').toLowerCase();
  const arg2 = (c.args[1] || '').toLowerCase();
  const rest = c.args.slice(1).join(' ').trim().toLowerCase();

  if (sub === 'on' || sub === 'off') {
    if (!c.isGroup) return c.reply(`For the global toggle use: ${c.prefix}guard global on|off`);
    g.exempt ||= {};
    if (sub === 'on') { delete g.exempt[c.from]; c.settings.antilink[c.from] = true; }
    else { g.exempt[c.from] = true; c.settings.antilink[c.from] = false; }
    c.save();
    return c.reply(`🛡️ Auto-Guard for this group: *${sub.toUpperCase()}*`);
  }
  if (sub === 'global' && ['on', 'off'].includes(arg2)) {
    g.enabled = arg2 === 'on'; c.save();
    return c.reply(`🛡️ Global Auto-Guard (all groups): *${arg2.toUpperCase()}*`);
  }
  if (sub === 'links' && ['on', 'off'].includes(arg2)) {
    g.links = arg2 === 'on'; c.save();
    return c.reply(`🔗 WA Group/Channel link blocking: *${arg2.toUpperCase()}*`);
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
    `WA Group/Channel Links: *${g.links !== false ? 'ON' : 'OFF'}* _(normal websites allowed)_\n` +
    `Bad-Word Mute: *${c.settings.badWords?.enabled !== false ? 'ON' : 'OFF'}*\n` +
    `Spam Keywords: ${g.keywords.length ? g.keywords.map(k => `\`${k}\``).join(', ') : 'none'}\n\n` +
    `Commands:\n` +
    `• ${c.prefix}guard on | off _(for this group)_\n` +
    `• ${c.prefix}guard global on | off\n` +
    `• ${c.prefix}guard links on | off\n` +
    `• ${c.prefix}guard add <word> | del <word>\n` +
    `• ${c.prefix}badword on | off | add <word> | del <word>`
  );
}});

cmd({ name: 'badword', alias: ['badwords', 'profanity'], category: G, owner: true, desc: 'Auto-mute settings for abusive language', run: c => {
  const bw = c.settings.badWords;
  const sub = (c.args[0] || '').toLowerCase();
  const rest = c.args.slice(1).join(' ').trim().toLowerCase();
  if (sub === 'on' || sub === 'off') {
    bw.enabled = sub === 'on'; c.save();
    return c.reply(`🔇 Bad-word Auto-Mute: *${sub.toUpperCase()}*`);
  }
  if (sub === 'time') {
    const mins = Math.max(0, Math.min(43200, Math.floor(+rest) || 0));
    bw.muteMinutes = mins; c.save();
    return c.reply(`⏱ Mute duration set to: *${mins ? mins + ' min' : 'Permanent (until unmuted)'}*`);
  }
  if (sub === 'add' && rest) {
    if (!bw.words.includes(rest)) bw.words.push(rest);
    c.save();
    return c.reply(`✅ Bad word added: *${rest}*`);
  }
  if (sub === 'del' && rest) {
    bw.words = bw.words.filter(w => w !== rest);
    c.save();
    return c.reply(`🗑 Bad word removed: *${rest}*`);
  }
  if (sub === 'list') {
    return c.reply(`🔇 *Blocked Bad Words (${bw.words.length})*\n` + (bw.words.length ? bw.words.join(', ') : 'none'));
  }
  c.reply(
    `🔇 *Bad-Word Auto-Mute*\n` +
    `Status: *${bw.enabled !== false ? 'ON' : 'OFF'}*\n` +
    `Mute Time: *${bw.muteMinutes ? bw.muteMinutes + ' min' : 'Permanent (until unmuted)'}*\n` +
    `Total Words: *${bw.words.length}*\n\n` +
    `• ${c.prefix}badword on | off\n` +
    `• ${c.prefix}badword time <minutes> _(0 = permanent)_\n` +
    `• ${c.prefix}badword add <word>\n` +
    `• ${c.prefix}badword del <word>\n` +
    `• ${c.prefix}badword list`
  );
}});

cmd({ name: 'muteuser', alias: ['chatban'], category: G, group: true, owner: true, botAdmin: true, desc: 'Mute (chat ban) a member in the group', run: async c => {
  const t = c.target();
  if (!t) return c.reply(`Mention/reply to a user or enter a number.\nExample: ${c.prefix}muteuser @user 60`);
  const minsArg = c.mentioned?.length ? c.args[1] : (c.quotedSender ? c.args[0] : c.args[1]);
  const mins = Math.max(0, Math.min(43200, Math.floor(+minsArg) || 0));
  const meta = await c.meta();
  const tNum = c.num(t);
  const p = meta.participants.find(x => [x.id, x.phoneNumber, x.lid].filter(Boolean).map(c.num).includes(tNum));
  if (p?.admin) return c.reply('⛔ A group admin cannot be muted.');
  const altNum = p ? ([p.id, p.phoneNumber, p.lid].filter(Boolean).map(c.num).find(n => n !== tNum) || '') : '';
  c.settings.muted ||= {};
  c.settings.muted[c.from] ||= {};
  c.settings.muted[c.from][tNum] = { jid: t, alt: altNum, until: mins > 0 ? Date.now() + mins * 60000 : 0, reason: 'manual', at: Date.now() };
  c.save();
  await c.sock.sendMessage(c.from, {
    text: `🔇 @${tNum} has been *muted* in this group${mins > 0 ? ` (${mins} min)` : ''}. Their messages will be deleted automatically.`,
    mentions: [t],
  }, { quoted: c.m });
}});

cmd({ name: 'unmuteuser', alias: ['chatunban'], category: G, group: true, owner: true, desc: 'Unmute a muted member', run: async c => {
  const t = c.target();
  if (!t) return c.reply(`Mention/reply to a user or enter a number.\nExample: ${c.prefix}unmuteuser @user`);
  const tNum = c.num(t);
  const meta = await c.meta();
  const p = meta.participants.find(x => [x.id, x.phoneNumber, x.lid].filter(Boolean).map(c.num).includes(tNum));
  const nums = new Set([tNum, ...(p ? [p.id, p.phoneNumber, p.lid].filter(Boolean).map(c.num) : [])]);
  const mMap = c.settings.muted?.[c.from];
  let removed = false;
  if (mMap) {
    for (const [k, v] of Object.entries(mMap)) {
      if (nums.has(k) || nums.has(c.num(v?.jid)) || (v?.alt && nums.has(v.alt))) {
        delete mMap[k]; removed = true;
      }
    }
    if (removed) c.save();
  }
  if (!removed) return c.reply(`ℹ️ @${tNum} is not on the mute list.`, { mentions: [t] });
  await c.sock.sendMessage(c.from, { text: `🔊 @${tNum} has been unmuted in this group.`, mentions: [t] }, { quoted: c.m });
}});

cmd({ name: 'muted', category: G, group: true, owner: true, desc: 'List of muted members in the group', run: c => {
  const mMap = c.settings.muted?.[c.from] || {};
  const now = Date.now();
  const active = Object.entries(mMap).filter(([, v]) => v && (v.until === 0 || v.until > now));
  if (!active.length) return c.reply('🔊 No members are muted in this group.');
  const lines = active.map(([k, v], i) => `${i + 1}. +${v.alt || k} (${v.until ? Math.ceil((v.until - now) / 60000) + 'm left' : 'permanent'})`);
  c.reply(`🔇 *Muted Members (${active.length})*\n` + lines.join('\n') + `\n\nUnmute: ${c.prefix}unmuteuser @user`);
}});

cmd({ name: 'warnings', alias: ['warns'], category: G, group: true, owner: true, desc: 'View active first-warnings in the group', run: c => {
  const wMap = c.settings.warnings?.[c.from] || {};
  const list = Object.entries(wMap).filter(([, v]) => v?.count > 0);
  if (!list.length) return c.reply('✅ There are no pending warnings in this group.');
  const lines = list.map(([k, v], i) => `${i + 1}. +${v.alt || k} — ${v.reason || 'rule violation'}`);
  c.reply(`⚠️ *Active Last Warnings (${list.length})*\n` + lines.join('\n') + `\n\nReset: ${c.prefix}clearwarn @user`);
}});

cmd({ name: 'clearwarn', alias: ['unwarn'], category: G, group: true, owner: true, desc: 'Clear a member\'s warning', run: async c => {
  const t = c.target();
  if (!t) return c.reply(`Mention/reply to a user or enter a number.\nExample: ${c.prefix}clearwarn @user`);
  const tNum = c.num(t);
  const meta = await c.meta();
  const p = meta.participants.find(x => [x.id, x.phoneNumber, x.lid].filter(Boolean).map(c.num).includes(tNum));
  const nums = new Set([tNum, ...(p ? [p.id, p.phoneNumber, p.lid].filter(Boolean).map(c.num) : [])]);
  const wMap = c.settings.warnings?.[c.from];
  let cleared = false;
  if (wMap) {
    for (const [k, v] of Object.entries(wMap)) {
      if (nums.has(k) || nums.has(c.num(v?.jid)) || (v?.alt && nums.has(v.alt))) {
        delete wMap[k]; cleared = true;
      }
    }
    if (cleared) c.save();
  }
  if (!cleared) return c.reply(`ℹ️ @${tNum} has no pending warning.`, { mentions: [t] });
  await c.sock.sendMessage(c.from, { text: `✅ The warning for @${tNum} has been cleared.`, mentions: [t] }, { quoted: c.m });
}});

cmd({ name: 'welcome', category: G, group: true, owner: true, desc: '👋 Welcome/Goodbye on/off', run: async c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['on', 'off'].includes(v)) return c.reply(`${c.prefix}welcome on  or  ${c.prefix}welcome off\nCurrent: ${c.settings.welcome[c.from] ? 'ON' : 'OFF'}`);
  c.settings.welcome[c.from] = v === 'on'; c.save();
  c.reply(`👋 Welcome/Goodbye: *${v.toUpperCase()}*`);
}});

cmd({ name: 'leave', category: G, group: true, owner: true, desc: 'Make the bot leave the group', run: async c => { await c.reply('👋 Bye!'); await c.sock.groupLeave(c.from); } });

cmd({ name: 'automention', alias: ['mention'], category: G, owner: true, desc: 'Mention the owner only on warnings or keywords', run: c => {
  const mn = c.settings.mention;
  const sub = (c.args[0] || '').toLowerCase();
  const rest = c.args.slice(1).join(' ').trim();
  if (sub === 'on' || sub === 'off') {
    mn.enabled = sub === 'on'; c.save();
    return c.reply(`🔔 Auto-Mention: *${sub.toUpperCase()}* (mode: *${mn.mode}*)`);
  }
  if (sub === 'number') {
    const n = rest.replace(/\D/g, '');
    if (n && n.length < 8) return c.reply('❌ Enter a valid number with country code, e.g. 15551234567');
    mn.number = n; c.save();
    return c.reply(`📞 Mention number set to: *${n ? '+' + n : 'Bot own number'}*`);
  }
  if (sub === 'mode' && ['warnings', 'keywords'].includes(rest.toLowerCase())) {
    mn.mode = rest.toLowerCase(); c.save();
    return c.reply(`🎯 Auto-Mention mode: *${mn.mode}*`);
  }
  if (sub === 'cooldown') {
    const sec = Math.max(30, Math.min(3600, Math.floor(+rest) || 60));
    mn.cooldownSec = sec; c.save();
    return c.reply(`⏱ Auto-Mention cooldown: *${sec}s*`);
  }
  if (sub === 'text' && rest) {
    mn.text = rest.slice(0, 120); c.save();
    return c.reply(`💬 Mention prefix set to: *${mn.text}*`);
  }
  if (sub === 'keywords') {
    mn.keywords = rest.split(',').map(s => s.trim().toLowerCase()).filter(Boolean); c.save();
    return c.reply(`🏷 Mention keywords: ${mn.keywords.length ? mn.keywords.join(', ') : 'none'}`);
  }
  c.reply(
    `🔔 *Auto-Mention Settings*\n` +
    `Status: *${mn.enabled ? 'ON' : 'OFF'}*\n` +
    `Target: *${mn.number ? '+' + mn.number : 'Connected Bot Number'}*\n` +
    `Mode: *${mn.mode}* | Cooldown: *${mn.cooldownSec}s*\n` +
    `Text: ${mn.text}\n\n` +
    `Commands:\n` +
    `• ${c.prefix}automention on | off\n` +
    `• ${c.prefix}automention number 15551234567\n` +
    `• ${c.prefix}automention mode warnings | keywords\n` +
    `• ${c.prefix}automention keywords order, urgent\n` +
    `• ${c.prefix}automention cooldown 60`
  );
}});

async function reportBroadcastResult(c, summary) {
  if (!c.isGroup) return c.reply(summary);
  const selfNum = c.num(c.sock.user?.id || c.senderAlt || c.sender);
  if (selfNum) {
    await c.sock.sendMessage(selfNum + '@s.whatsapp.net', { text: summary }).catch(() => {});
  }
}

cmd({ name: 'rules', alias: ['postrules'], category: G, owner: true, desc: 'Send the Group/Channel illegal-activity rules notice', run: async c => {
  const arg = (c.args[0] || '').toLowerCase();
  if (arg === 'all') {
    if (!c.isOwner) return c.reply('⛔ Only the owner can broadcast to all groups.');
    if ((c.session?.restrictedUntil || 0) > Date.now()) {
      return c.reply('⏳ WhatsApp account is in a temporary restriction cooldown. Broadcast paused.');
    }
    c.session.locks ||= new Set();
    if (c.session.locks.has('broadcast')) {
      return c.reply('⏳ A broadcast is already running. Please wait for it to finish.');
    }
    c.session.locks.add('broadcast');
    let r;
    try {
      r = await publishRules({ sock: c.sock, session: c.session, rules: c.settings.rules, target: 'all_groups' });
    } finally {
      c.session.locks.delete('broadcast');
    }
    if (!r.sentCount) return c.reply('ℹ️ No group found where the bot is an admin.');
    const summary = `✅ Rules notice sent to *${r.sentCount}* admin group(s)${r.aborted ? ' _(stopped early due to WhatsApp safety/restriction check)_' : ''}.`;
    return reportBroadcastResult(c, summary);
  }
  if (c.isGroup) {
    await c.sock.sendMessage(c.from, { text: c.settings.rules.text });
    return;
  }
  await c.reply(c.settings.rules.text);
}});

cmd({ name: 'setrules', category: G, owner: true, desc: 'Update the Group/Channel rules notice text', run: c => {
  const body = c.text.slice(c.prefix.length + 8).trim();
  if (!body) return c.reply(`Example:\n${c.prefix}setrules ⚠️ Illegal activity and unauthorized links are not allowed...`);
  c.settings.rules.text = body.slice(0, 1500);
  c.save();
  c.reply('✅ Rules notice updated.');
}});

cmd({ name: 'update', alias: ['notice'], category: G, owner: true, desc: 'Send a violation & rules notice to all groups (use .update tag to mention everyone)', run: async c => {
  if ((c.session?.restrictedUntil || 0) > Date.now()) {
    return c.reply('⏳ WhatsApp account is in a temporary restriction cooldown. Broadcast paused to protect your account.');
  }
  c.session.locks ||= new Set();
  if (c.session.locks.has('broadcast')) return c.reply('⏳ A broadcast is already running. Please wait for it to finish.');
  c.session.locks.add('broadcast');
  let r;
  try {
    const escP = c.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    let body = c.text.replace(new RegExp('^' + escP + '(?:update|notice)\\s*', 'i'), '').trim();
    const tagAll = /^tag(?:\s|$)/i.test(body);
    if (tagAll) body = body.replace(/^tag\s*/i, '').trim();
    r = await publishRules({
      sock: c.sock, session: c.session, rules: c.settings.rules, target: 'all_groups',
      updateText: body, includeRule: true, tagAll,
    });
  } finally {
    c.session.locks.delete('broadcast');
  }
  if (!r.sentCount) return c.reply('ℹ️ No group found to post in.');
  const summary = `📢 Violation & Rules Notice sent to *${r.sentCount}/${r.total}* group(s)${r.tagAll ? ' (members tagged)' : ''}${r.aborted ? ' _(stopped early due to WhatsApp safety/restriction check)_' : ''}.`;
  await reportBroadcastResult(c, summary);
}});

// plain = send only the text / media, with no Channel badge and no Channel link
const forwardPost = plain => async c => {
  // Status messages from a Channel or group go to your own private chat, so followers/members never see them.
  const selfNum = c.num(c.sock.user?.id || '');
  const isPublic = c.isGroup || c.from.endsWith('@newsletter');
  const tell = text => (isPublic && selfNum)
    ? c.sock.sendMessage(selfNum + '@s.whatsapp.net', { text }).catch(e => console.error('[forward] notify:', e?.message || e))
    : c.reply(text);

  if ((c.session?.restrictedUntil || 0) > Date.now()) {
    return tell('⏳ WhatsApp account is in a temporary restriction cooldown. Broadcast paused to protect your account.');
  }
  const msg = c.m.message?.ephemeralMessage?.message || c.m.message;
  const ci = msg?.extendedTextMessage?.contextInfo;
  if (!ci?.quotedMessage) return tell(`Reply to the post you want to send, with just ${c.prefix}forward as your reply.`);
  c.session.locks ||= new Set();
  if (c.session.locks.has('broadcast')) return tell('⏳ A broadcast is already running. Please wait for it to finish.');
  c.session.locks.add('broadcast');
  let r;
  try {
    await tell('📤 Forwarding started…');
    const cached = c.session.posts?.get(`${c.from}:${ci.stanzaId}`);
    let original = hasContent(cached?.message) ? cached : null;
    let fetchInfo = '';
    if (!original && c.from.endsWith('@newsletter')) {
      try {
        const found = await fetchPost(c.sock, c.from, ci.stanzaId);
        fetchInfo = found.info;
        if (hasContent(found.message)) original = { message: found.message, key: { server_id: found.serverId } };
      } catch (e) { fetchInfo = e.message; }
    }
    const source = original?.message || ci.quotedMessage;
    if (c.from.endsWith('@newsletter') && !hasContent(source)) {
      return tell(`❌ Forward failed: could not read this post (${fetchInfo}).\nForward the post to your "Message yourself" chat and reply ${c.prefix}forward there.`);
    }
    let channel = null, channelLink = c.settings.rules.channelLink;
    if (!plain && c.from.endsWith('@newsletter')) {
      const meta = await Promise.race([
        Promise.resolve(c.sock.newsletterMetadata?.('jid', c.from)).catch(() => null),
        new Promise(done => setTimeout(done, 10000).unref?.()),
      ]);
      const name = meta?.name || meta?.thread_metadata?.name?.text || 'Channel';
      const invite = meta?.invite || meta?.thread_metadata?.invite;
      channel = { jid: c.from, name, serverId: original?.key?.server_id || original?.newsletterServerId || ci.stanzaId };
      if (!channelLink && invite) channelLink = `https://whatsapp.com/channel/${invite}`;
    }
    // A Channel post that was forwarded to a private chat keeps its Channel badge.
    const from = Object.values(source).find(v => v?.contextInfo?.forwardedNewsletterMessageInfo)?.contextInfo.forwardedNewsletterMessageInfo;
    if (!plain && !channel && from) channel = { jid: from.newsletterJid, name: from.newsletterName, serverId: from.serverMessageId };
    console.log(`[forward] ${fetchInfo} original=${original ? Object.keys(original.message).join(',') : 'not cached'} quoted=${Object.keys(ci.quotedMessage).join(',')}`);
    r = await broadcastQuoted({
      sock: c.sock, session: c.session, quoted: source, channel, plain,
      quotedKey: { remoteJid: c.from, id: ci.stanzaId, participant: ci.participant },
      channelLink: plain ? '' : channelLink,
    });
  } catch (e) {
    console.error('[forward]', e);
    return tell(`❌ Forward failed: ${e.message || e}`);
  } finally {
    c.session.locks.delete('broadcast');
  }
  if (!r.total) return tell('ℹ️ No group found to post in.');
  let summary = `📢 Post forwarded to *${r.sentCount}/${r.total}* group(s)${r.aborted ? ' _(stopped early due to WhatsApp safety/restriction check)_' : ''}.`;
  if (r.failed.length) summary += `\nFailed: ${r.failed.length} (last error: ${r.failed[r.failed.length - 1]})`;
  await tell(summary);
};

cmd({ name: 'forward', alias: ['fwd'], category: G, owner: true, desc: 'Reply to a post with .forward: send it to every group with the Channel link', run: forwardPost(false) });
cmd({ name: 'push', category: G, owner: true, desc: 'Reply to a post with .push: send only its text / photo to every group, without the Channel', run: forwardPost(true) });

cmd({ name: 'postupdate', alias: ['postchannel'], category: G, owner: true, desc: 'Post an update + rules to a Group or Channel', run: async c => {
  const body = c.text.replace(new RegExp('^' + c.prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:postupdate|postchannel)\\s*', 'i'), '').trim();
  if (!body) {
    return c.reply(
      `Example (in a Group):\n${c.prefix}postupdate A new server update is available!\n\n` +
      `Example (on a Channel):\n${c.prefix}postchannel https://whatsapp.com/channel/... | A new update is available!`
    );
  }
  if (body.includes('|') || c.text.toLowerCase().startsWith(c.prefix + 'postchannel')) {
    let ch = c.settings.rules.channelLink || c.settings.rules.channelJid, updateText = body;
    if (body.includes('|')) {
      const idx = body.indexOf('|');
      ch = body.slice(0, idx).trim();
      updateText = body.slice(idx + 1).trim();
    }
    const res = await publishRules({ sock: c.sock, session: c.session, rules: c.settings.rules, target: 'channel', channelInput: ch, updateText, includeRule: true });
    c.settings.rules.channelJid = res.targetJid;
    c.settings.rules.channelLink = ch.includes('|') ? '' : ch;
    c.save();
    return c.reply(`✅ Update + Rules posted to the WhatsApp Channel!`);
  }
  if (!c.isGroup) return c.reply(`Provide a Channel link or run this command inside a group.\nExample: ${c.prefix}postchannel https://whatsapp.com/channel/... | Update`);
  await publishRules({ sock: c.sock, session: c.session, rules: c.settings.rules, target: 'group', currentGroupJid: c.from, updateText: body, includeRule: true });
}});

cmd({ name: 'group', alias: ['admin', 'mygroups', 'admingroups'], category: G, owner: true, desc: 'Show the names and links of groups where you are an admin', run: async c => {
  const groups = await c.sock.groupFetchAllParticipating();
  const entries = Object.entries(groups || {});
  const botNums = new Set([c.num(c.sock.user?.id), c.num(c.sock.user?.lid)].filter(Boolean));
  const ownerNums = new Set([
    ...botNums,
    c.num(c.sender),
    c.num(c.senderAlt),
    ...(config.OWNER_NUMBERS || []).map(c.num),
  ].filter(Boolean));

  c.session.inviteCache ||= new Map();
  const nowMs = Date.now();
  const found = [];
  let liveFetched = 0;
  for (const [jid, g] of entries) {
    const parts = g.participants || [];
    let role = null;
    let botIsAdmin = false;
    for (const p of parts) {
      if (!p.admin && !p.isAdmin && !p.isSuperAdmin) continue;
      const pNums = [p.id, p.phoneNumber, p.lid].filter(Boolean).map(c.num);
      if (pNums.some(n => botNums.has(n))) botIsAdmin = true;
      if (pNums.some(n => ownerNums.has(n))) {
        role = (p.admin === 'superadmin' || p.isSuperAdmin) ? '👑 Creator' : (role || '👮 Admin');
      }
    }
    if (!role) continue;
    let link = null;
    if (botIsAdmin) {
      let code = g.inviteCode;
      if (!code) {
        const cached = c.session.inviteCache.get(jid);
        if (cached && nowMs - cached.t < 600000) code = cached.code;
      }
      if (!code && (c.session.restrictedUntil || 0) <= Date.now()) {
        if (liveFetched > 0) {
          await new Promise(r => setTimeout(r, 700 + Math.floor(Math.random() * 600)));
        }
        code = await c.sock.groupInviteCode(jid).catch(() => null);
        liveFetched++;
      }
      if (code) {
        c.session.inviteCache.set(jid, { code, t: Date.now() });
        while (c.session.inviteCache.size > 500) c.session.inviteCache.delete(c.session.inviteCache.keys().next().value);
        link = 'https://chat.whatsapp.com/' + code;
      }
    }
    found.push({
      name: g.subject || jid,
      role,
      members: g.size || parts.length,
      link,
    });
  }

  if (!found.length) {
    return c.reply(`ℹ️ You are not an admin in any group right now (Total groups: *${entries.length}*).`);
  }

  const lines = found.map((x, i) =>
    `*${i + 1}.* *${x.name}* (${x.role} · ${x.members} members)\n` +
    (x.link ? `🔗 ${x.link}` : '🔒 Link unavailable (bot is not admin in this group)')
  ).join('\n\n');

  await c.reply(
    `👮 *Admin Groups (${found.length}/${entries.length})*\n` +
    `━━━━━━━━━━━━━━━━━━\n\n` +
    lines
  );
}});
