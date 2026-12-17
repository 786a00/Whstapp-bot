const { cmd, registry } = require('../lib/commands');
const config = require('../config');
const pkg = require('../package.json');
const start = Date.now();
const fmt = ms => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 86400)}d ${Math.floor(s / 3600) % 24}h ${Math.floor(s / 60) % 60}m ${s % 60}s`; };

const CAT_META = [
  { key: 'store', icon: '🛒', label: 'Store & Orders' },
  { key: 'learn', icon: '📚', label: 'Learning Center' },
  { key: 'group', icon: '🛡️', label: 'Group Admin & Guard' },
  { key: 'shop', icon: '🔧', label: 'Repair Shop' },
  { key: 'tools', icon: '🧰', label: 'Tools & Media' },
  { key: 'owner', icon: '⚙️', label: 'Owner Controls' },
  { key: 'general', icon: '📌', label: 'General' },
];

function visibleCategories(c) {
  const disabled = new Set(c.settings.disabled || []);
  const byCat = {};
  for (const x of registry) {
    if (disabled.has(x.name)) continue;
    if ((x.owner || x.admin) && !c.isOwner) continue;
    if (!c.isOwner && !['store', 'learn'].includes(x.category)) continue;
    (byCat[x.category] ||= []).push(x);
  }
  const ordered = [];
  for (const m of CAT_META) {
    if (byCat[m.key]?.length) ordered.push({ ...m, cmds: byCat[m.key] });
  }
  for (const [k, list] of Object.entries(byCat)) {
    if (!CAT_META.some(m => m.key === k) && list.length) {
      ordered.push({ key: k, icon: '📦', label: k.toUpperCase(), cmds: list });
    }
  }
  return ordered;
}

const brandName = c => String(c.settings?.brandName || '').trim() || config.BOT_NAME;

function headerBlock(c, total) {
  const brand = brandName(c);
  const react = c.settings.react === undefined ? '✅' : c.settings.react;
  const guard = c.settings.guard?.enabled !== false ? 'ON' : 'OFF';
  return (
    `⚡ *${brand}* · v${pkg.version}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `Prefix: \`${c.prefix}\`  •  Mode: \`${c.settings.mode}\`\n` +
    `React: ${react || 'OFF'}  •  Guard: \`${guard}\`  •  Cmds: *${total}*\n` +
    `Uptime: \`${fmt(Date.now() - start)}\`\n`
  );
}

function formatCategoryScreen(c, cat) {
  const brand = brandName(c);
  const rows = cat.cmds.map(x =>
    `  ▸ *${c.prefix}${x.name}*${(x.owner || x.admin) ? ' 🔒' : ''}${x.desc ? `\n     _${x.desc}_` : ''}`
  ).join('\n');
  return (
    `${cat.icon} *${cat.label}* (${cat.cmds.length}) · _${brand}_\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `${rows}\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `↩️ Back: *${c.prefix}menu*  •  All: *${c.prefix}menu all*`
  );
}

function formatFullMenu(c, cats) {
  const total = cats.reduce((n, x) => n + x.cmds.length, 0);
  let t = headerBlock(c, total);
  for (const cat of cats) {
    t += `\n${cat.icon} *${cat.label.toUpperCase()}*\n`;
    t += cat.cmds.map(x => `  • *${c.prefix}${x.name}*${(x.owner || x.admin) ? ' 🔒' : ''}${x.desc ? ` — ${x.desc}` : ''}`).join('\n') + '\n';
  }
  return t.trim();
}

function formatAppHome(c, cats) {
  const total = cats.reduce((n, x) => n + x.cmds.length, 0);
  const lines = cats.map((cat, i) => {
    const preview = cat.cmds.slice(0, 3).map(x => `${c.prefix}${x.name}`).join(', ');
    const more = cat.cmds.length > 3 ? ` +${cat.cmds.length - 3}` : '';
    return `*${i + 1}.* ${cat.icon} *${cat.label}* (${cat.cmds.length})\n    ${preview}${more}`;
  }).join('\n\n');
  return (
    headerBlock(c, total) +
    `\n📱 *App Menu* _(reply 1-${cats.length} or 0 for all)_\n\n` +
    `${lines}\n\n` +
    `*0.* 📋 *View All Commands*\n` +
    `━━━━━━━━━━━━━━━━━━\n` +
    `💡 Example: *${c.prefix}menu 2* or just type *2*`
  );
}

cmd({ name: 'menu', alias: ['help', 'commands'], desc: 'App-style command menu', run: async c => {
  const cats = visibleCategories(c);
  const arg = (c.args[0] || '').toLowerCase();

  if (!c.isOwner) {
    if (!cats.length) return c.reply('ℹ️ No customer commands are currently enabled.');
    const sections = cats.map(cat =>
      `${cat.icon} *${cat.label}*\n` +
      cat.cmds.map(x => `  ▸ *${c.prefix}${x.name}*${x.desc ? `\n     _${x.desc}_` : ''}`).join('\n')
    ).join('\n\n');
    return c.reply(`⚡ *${brandName(c)} · Menu*\n━━━━━━━━━━━━━━━━━━\n${sections}`);
  }

  if (arg === 'all' || arg === '0' || (!arg && c.settings.menuStyle === 'full')) {
    return c.reply(formatFullMenu(c, cats));
  }

  if (arg) {
    const idx = /^\d+$/.test(arg) ? +arg - 1 : -1;
    const picked = idx >= 0 ? cats[idx] : cats.find(x => x.key === arg || x.label.toLowerCase().includes(arg));
    if (!picked) {
      c.markMenuOpen();
      return c.reply(`❌ Section not found.\n\n` + formatAppHome(c, cats));
    }
    c.markMenuOpen();
    return c.reply(formatCategoryScreen(c, picked));
  }

  c.markMenuOpen();

  // Optional native interactive list menu (WhatsApp mobile apps) with safe fallback to App Home text.
  if (c.settings.menuStyle === 'native') {
    try {
      const total = cats.reduce((n, x) => n + x.cmds.length, 0);
      await c.sock.sendMessage(c.from, {
        interactive: {
          header: { title: `${brandName(c)} · v${pkg.version}` },
          body: `Prefix: ${c.prefix} • Mode: ${c.settings.mode} • Commands: ${total}`,
          footer: 'Select a category to open commands',
          nativeFlow: {
            buttons: [{
              type: 'single_select',
              title: '📱 Open App Menu',
              sections: [{
                title: 'Categories',
                rows: [
                  ...cats.map((cat, i) => ({
                    id: `${c.prefix}menu ${i + 1}`,
                    title: `${cat.icon} ${cat.label}`,
                    description: `${cat.cmds.length} commands (${cat.cmds.slice(0, 3).map(x => c.prefix + x.name).join(', ')})`,
                  })),
                  { id: `${c.prefix}menu all`, title: '📋 All Commands', description: 'Show complete command list' },
                ],
              }],
            }],
          },
        },
      }, { quoted: c.m });
      return;
    } catch {}
  }

  await c.reply(formatAppHome(c, cats));
}});

cmd({ name: 'ping', owner: true, desc: 'Speed check', run: async c => {
  const t = Date.now(); const r = await c.reply('🏓 ...');
  if (r?.key) await c.sock.sendMessage(c.from, { text: `🏓 Pong! ${Date.now() - t}ms`, edit: r.key });
}});

cmd({ name: 'alive', owner: true, desc: 'Check if the bot is online', run: c => c.reply(`✅ *${brandName(c)} v${pkg.version}* is online!\nType *${c.prefix}menu* to open the App Menu.`) });
cmd({ name: 'runtime', alias: ['uptime'], owner: true, desc: 'How long the bot has been running', run: c => c.reply('⏱ ' + fmt(Date.now() - start)) });
cmd({ name: 'owner', owner: true, desc: 'Owner contact', run: async c => {
  const n = c.num(c.sock.user.id);
  const vcard = `BEGIN:VCARD\nVERSION:3.0\nFN:Owner\nTEL;type=CELL;waid=${n}:+${n}\nEND:VCARD`;
  await c.sock.sendMessage(c.from, { contacts: { displayName: 'Owner', contacts: [{ vcard }] } }, { quoted: c.m });
}});
cmd({ name: 'time', owner: true, desc: 'Current time (e.g. .time UTC)', run: c => {
  const tz = c.args[0] || 'UTC';
  try { c.reply('🕒 ' + new Date().toLocaleString('en-US', { timeZone: tz, dateStyle: 'full', timeStyle: 'medium' }) + `\n(${tz})`); }
  catch { c.reply('❌ Invalid timezone. Example: UTC, America/New_York, Europe/London, Asia/Dubai'); }
}});
cmd({ name: 'about', owner: true, desc: 'Bot and version information', run: c => c.reply(`*${brandName(c)} v${pkg.version}* — multi-user WhatsApp bot.\nStable SQLite session + QR/Pairing Code login.`) });
