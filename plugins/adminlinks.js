// .all admin: invite links of every group where this number is an admin.
const { cmd } = require('../lib/commands');
const sleep = ms => new Promise(r => setTimeout(r, ms));

cmd({ name: 'all', category: 'group', owner: true, noCooldown: true, desc: '.all admin: links of groups you administer. .all links: also groups that let members invite (sent to you only)', run: async c => {
  const mode = (c.args[0] || '').toLowerCase();
  if (mode !== 'admin' && mode !== 'links') return c.reply(`Use: ${c.prefix}all admin  or  ${c.prefix}all links`);
  const me = [c.sock.user?.id, c.sock.user?.lid, c.sock.authState?.creds?.me?.lid].filter(Boolean).map(c.num);
  // Never dump every private link into a group: send them to your own chat instead.
  // Links of groups you do not administer only ever go to your own chat.
  const target = c.isGroup || mode === 'links' ? c.num(c.sock.user.id) + '@s.whatsapp.net' : c.from;
  const send = text => c.sock.sendMessage(target, { text });

  c.session.locks ||= new Set();
  if (c.session.locks.has('adminlinks')) return send('⏳ The link list is already being prepared.');
  c.session.locks.add('adminlinks');
  try {
    const groups = Object.values(await c.sock.groupFetchAllParticipating())
      // memberAddMode: the group's admins let ordinary members invite others.
      .filter(g => (mode === 'links' && g.memberAddMode && !g.isCommunity) || g.participants?.some(p => p.admin && [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean).some(x => me.includes(c.num(x)))));
    if (!groups.length) return send('ℹ️ No group found whose link this number is allowed to get.');
    await send(`🔎 Collecting links of ${groups.length} group(s). This takes about ${Math.ceil(groups.length * 2 / 60)} minute(s).`);
    const lines = [];
    let failed = 0, stopped = false;
    for (const g of groups) {
      if (c.session.state && c.session.state !== 'connected') { stopped = true; break; }
      try {
        lines.push(`*${lines.length + 1}. ${g.subject || 'Group'}*\nhttps://chat.whatsapp.com/${await c.sock.groupInviteCode(g.id)}`);
      } catch (e) {
        if (/429|rate/i.test(`${e?.data || ''} ${e?.message || ''}`)) { stopped = true; break; }
        failed++;
      }
      await sleep(1500 + Math.random() * 1000);
    }
    for (let i = 0; i < lines.length; i += 40) await send(lines.slice(i, i + 40).join('\n\n'));
    await send(`✅ ${lines.length}/${groups.length} links listed.${failed ? ` Failed: ${failed}.` : ''}${stopped ? ' Stopped early (WhatsApp limit or disconnect). Try again later.' : ''}`);
  } finally {
    c.session.locks.delete('adminlinks');
  }
}});
