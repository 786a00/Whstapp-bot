const { cmd, find } = require('../lib/commands');
const config = require('../config');
const sessions = require('../lib/session');
const O = 'owner';

cmd({ name: 'setbrand', alias: ['brand'], category: O, owner: true, desc: 'Set custom bot/panel brand name (or reset)', run: c => {
  const b = c.q.trim().slice(0, 40);
  if (!b) return c.reply(`Current brand: *${String(c.settings?.brandName || '').trim() || config.BOT_NAME}*\nExample: ${c.prefix}setbrand MyBrand\nReset to default: ${c.prefix}setbrand reset`);
  c.settings.brandName = b.toLowerCase() === 'reset' ? '' : b;
  c.save();
  c.reply(`🏷️ Brand name updated to: *${c.settings.brandName || config.BOT_NAME}*`);
}});

cmd({ name: 'mode', category: O, owner: true, desc: 'public / private', run: c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['public', 'private'].includes(v)) return c.reply(`Current: *${c.settings.mode}*\n${c.prefix}mode public  |  ${c.prefix}mode private`);
  c.settings.mode = v; c.save(); c.reply(`Mode: *${v}*` + (v === 'private' ? '\n(only you can run commands now)' : ''));
}});

cmd({ name: 'setprefix', category: O, owner: true, desc: 'Change the prefix', run: c => {
  const p = c.args[0];
  if (!p || p.length > 3) return c.reply('Enter a prefix of 1-3 characters, e.g. ! or #');
  c.settings.prefix = p; c.save(); c.reply(`New prefix: *${p}*`);
}});

cmd({ name: 'setreact', alias: ['react'], category: O, owner: true, desc: 'Command reaction emoji (e.g. ✅, 🐍, off)', run: async c => {
  const v = (c.args[0] || '').trim();
  if (!v) return c.reply(`Current reaction: *${c.settings.react || 'off'}*\nExample:\n${c.prefix}setreact ✅\n${c.prefix}setreact 🐍\n${c.prefix}setreact off`);
  c.settings.react = v.toLowerCase() === 'off' ? 'off' : v.slice(0, 8);
  c.save();
  if (c.settings.react !== 'off') await c.react(c.settings.react);
  await c.reply(`Bot command reaction set to: *${c.settings.react}*`);
}});

cmd({ name: 'setmenu', category: O, owner: true, desc: 'Menu style: app | full | native', run: c => {
  const v = (c.args[0] || '').toLowerCase();
  if (!['app', 'full', 'native'].includes(v)) {
    return c.reply(`Current menu style: *${c.settings.menuStyle || 'app'}*\nOptions:\n• *app* — Clean category App Menu (1-6 reply)\n• *full* — Complete command list\n• *native* — WhatsApp interactive dropdown`);
  }
  c.settings.menuStyle = v; c.save();
  c.reply(`📱 Menu style set to: *${v}*`);
}});

cmd({ name: 'cmd', category: O, owner: true, desc: 'Turn a command on/off (.cmd off dice)', run: c => {
  const [act, rawName] = [(c.args[0] || '').toLowerCase(), (c.args[1] || '').toLowerCase()];
  if (!['on', 'off'].includes(act) || !rawName) return c.reply(`Example:\n${c.prefix}cmd off dice\n${c.prefix}cmd on dice`);
  const target = find(rawName);
  if (!target) return c.reply('❌ Command not found.');
  if (['menu', 'cmd', 'setreact'].includes(target.name)) return c.reply('⚠️ This core command cannot be disabled.');
  c.settings.disabled ||= [];
  if (act === 'off') {
    if (!c.settings.disabled.includes(target.name)) c.settings.disabled.push(target.name);
  } else {
    c.settings.disabled = c.settings.disabled.filter(x => x !== target.name);
  }
  c.save();
  c.reply(`${act === 'on' ? '✅ Enabled' : '🚫 Disabled'}: *${c.prefix}${target.name}*`);
}});

cmd({ name: 'block', category: O, owner: true, desc: 'Block a number', run: async c => { const t = c.target(); if (!t) return c.reply('Mention/reply to a user or enter a number.'); await c.sock.updateBlockStatus(t, 'block'); c.reply('🚫 Blocked'); } });
cmd({ name: 'unblock', category: O, owner: true, desc: 'Unblock a number', run: async c => { const t = c.target(); if (!t) return c.reply('Mention/reply to a user or enter a number.'); await c.sock.updateBlockStatus(t, 'unblock'); c.reply('✅ Unblocked'); } });

cmd({ name: 'autoreply', category: O, owner: true, desc: 'Keyword auto-reply (private chats)', run: c => {
  const ar = c.settings.autoreply, [sub, ...rest] = c.args, body = rest.join(' ');
  if (sub === 'on' || sub === 'off') { ar.on = sub === 'on'; c.save(); return c.reply(`Auto-reply: *${sub.toUpperCase()}*`); }
  if (sub === 'add') {
    const [k, ...v] = body.split('|');
    if (!k?.trim() || !v.join('|').trim()) return c.reply(`${c.prefix}autoreply add price | Rates are as follows...`);
    ar.rules.push({ k: k.trim().toLowerCase(), v: v.join('|').trim() }); c.save(); return c.reply('✅ Rule added.');
  }
  if (sub === 'del') { const i = +rest[0] - 1; if (!ar.rules[i]) return c.reply('Invalid number.'); ar.rules.splice(i, 1); c.save(); return c.reply('🗑 Deleted.'); }
  if (sub === 'list') return c.reply(ar.rules.length ? ar.rules.map((r, i) => `${i + 1}. *${r.k}* → ${r.v}`).join('\n') : 'No rules found.');
  c.reply(`*Auto-reply* (${ar.on ? 'ON' : 'OFF'})\n${c.prefix}autoreply on|off\n${c.prefix}autoreply add keyword | reply\n${c.prefix}autoreply list\n${c.prefix}autoreply del 1`);
}});

cmd({ name: 'logout', category: O, owner: true, desc: 'Disconnect the bot from this WhatsApp', run: async c => {
  await c.reply('👋 Logging out. Open the website to reconnect.');
  setTimeout(() => sessions.logout(c.session.id), 1000);
}});

cmd({ name: 'shutdown', category: 'general', owner: true, desc: 'Stop the bot without unlinking WhatsApp (send in your DM)', run: async c => {
  if (c.isGroup || c.from.endsWith('@newsletter')) return c.reply(`Send ${c.prefix}shutdown in your private chat.`);
  c.settings.shutdown = true;
  c.save();
  await c.reply(`🔴 Bot stopped. WhatsApp stays linked. Send ${c.prefix}start here to turn it on.`);
}});

cmd({ name: 'start', category: 'general', owner: true, desc: 'Turn the bot back on after shutdown', run: async c => {
  c.settings.shutdown = false;
  c.save();
  await c.reply('🟢 Bot is running.');
}});
