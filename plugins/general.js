const { cmd, registry } = require('../lib/commands');
const config = require('../config');
const start = Date.now();
const fmt = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h ${Math.floor(s / 60) % 60}m ${s % 60}s`; };

cmd({ name: 'menu', alias: ['help', 'commands'], desc: 'Saari commands ki list', run: async c => {
  const cats = {};
  for (const x of registry) (cats[x.category] ||= []).push(x);
  let t = `╭━━〔 *${config.BOT_NAME}* 〕━━╮\n┃ Prefix : ${c.prefix}\n┃ Mode   : ${c.settings.mode}\n┃ Uptime : ${fmt(Date.now() - start)}\n┃ Cmds   : ${registry.length}\n╰━━━━━━━━━━━━━━╯\n`;
  for (const [cat, list] of Object.entries(cats)) {
    t += `\n*━ ${cat.toUpperCase()} ━*\n` + list.map(x => `• ${c.prefix}${x.name}${x.desc ? ' — ' + x.desc : ''}`).join('\n') + '\n';
  }
  await c.reply(t.trim());
}});
cmd({ name: 'ping', desc: 'Speed check', run: async c => {
  const t = Date.now(); const r = await c.reply('🏓 ...');
  await c.sock.sendMessage(c.from, { text: `🏓 Pong! ${Date.now() - t}ms`, edit: r.key });
}});
cmd({ name: 'alive', desc: 'Bot chal raha hai?', run: c => c.reply(`✅ *${config.BOT_NAME}* online hai!\nType ${c.prefix}menu`) });
cmd({ name: 'runtime', alias: ['uptime'], desc: 'Bot kitni der se on hai', run: c => c.reply('⏱ ' + fmt(Date.now() - start)) });
cmd({ name: 'owner', desc: 'Owner ka contact', run: async c => {
  const n = c.num(c.sock.user.id);
  const vcard = `BEGIN:VCARD\nVERSION:3.0\nFN:Owner\nTEL;type=CELL;waid=${n}:+${n}\nEND:VCARD`;
  await c.sock.sendMessage(c.from, { contacts: { displayName: 'Owner', contacts: [{ vcard }] } }, { quoted: c.m });
}});
cmd({ name: 'time', desc: 'Waqt (e.g. .time Asia/Karachi)', run: c => {
  const tz = c.args[0] || 'Asia/Karachi';
  try { c.reply('🕒 ' + new Date().toLocaleString('en-GB', { timeZone: tz, dateStyle: 'full', timeStyle: 'medium' }) + `\n(${tz})`); }
  catch { c.reply('❌ Timezone galat hai. Misal: Asia/Karachi, Asia/Dubai, Europe/London'); }
}});
cmd({ name: 'about', desc: 'Bot ke baare mein', run: c => c.reply(`*${config.BOT_NAME}* — multi-user WhatsApp bot.\nHar user apne WhatsApp se QR ya pairing code se connect hota hai. Koi API key nahi chahiye.`) });
