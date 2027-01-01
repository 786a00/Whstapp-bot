// .all admin: invite links of every group where this number is an admin.
const { cmd } = require('../lib/commands');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PAUSE = 20 * 60000, MAX_PAUSES = 5, KEEP = 7 * 86400000;
const isLimit = e => /429|rate/i.test(`${e?.data || ''} ${e?.output?.statusCode || ''} ${e?.message || ''}`);

cmd({ name: 'all', category: 'group', owner: true, noCooldown: true, desc: '.all admin: links of groups you administer. .all links: also groups that let members invite (sent to you only)', run: async c => {
  const mode = (c.args[0] || '').toLowerCase();
  if (mode === 'stop') {
    c.session.stopLinks = true;
    return c.reply('🛑 Stopping the link list.');
  }
  if (mode !== 'admin' && mode !== 'links') return c.reply(`Use: ${c.prefix}all admin  or  ${c.prefix}all links`);
  const me = [c.sock.user?.id, c.sock.user?.lid, c.sock.authState?.creds?.me?.lid].filter(Boolean).map(c.num);
  // Never dump every private link into a group: send them to your own chat instead.
  // Links of groups you do not administer only ever go to your own chat.
  const target = c.isGroup || mode === 'links' ? c.num(c.sock.user.id) + '@s.whatsapp.net' : c.from;
  const send = text => c.sock.sendMessage(target, { text });

  c.session.locks ||= new Set();
  if (c.session.locks.has('adminlinks')) return send(`⏳ The link list is already being prepared. ${c.prefix}all stop cancels it.`);
  c.session.locks.add('adminlinks');
  c.session.stopLinks = false;
  try {
    const groups = Object.values(await c.sock.groupFetchAllParticipating())
      // memberAddMode: the group's admins let ordinary members invite others.
      .filter(g => (mode === 'links' && g.memberAddMode && !g.isCommunity) || g.participants?.some(p => p.admin && [p.id, p.lid, p.phoneNumber, p.jid].filter(Boolean).some(x => me.includes(c.num(x)))));
    if (!groups.length) return send('ℹ️ No group found whose link this number is allowed to get.');

    // Links already collected are reused, so a second run does not ask WhatsApp again.
    const cache = (c.settings.groupLinks ||= {});
    const fresh = g => cache[g.id] && Date.now() - cache[g.id].at < KEEP;
    const ordered = [...groups.filter(fresh), ...groups.filter(g => !fresh(g))];
    const todo = groups.length - groups.filter(fresh).length;
    await send(`🔎 ${groups.length} group(s), ${groups.length - todo} already saved. Collecting ${todo} slowly (about ${Math.ceil(todo * 10 / 60)} minute(s), longer if WhatsApp asks us to wait).`);

    let lines = [], count = 0, failed = 0, pauses = 0, streak = 0, stopped = '';
    const flush = async () => {
      for (let i = 0; i < lines.length; i += 40) await send(lines.slice(i, i + 40).join('\n\n'));
      lines = [];
    };
    const halted = () => (c.session.stopLinks ? 'stopped by you'
      : c.session.stale || (c.session.state && c.session.state !== 'connected') ? 'disconnected'
        : (c.session.restrictedUntil || 0) > Date.now() ? 'account restriction' : '');

    for (let i = 0; i < ordered.length && !(stopped = halted()); i++) {
      const g = ordered[i];
      if (!fresh(g)) {
        try {
          let timer;
          const code = await Promise.race([
            c.sock.groupInviteCode(g.id),
            new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('no reply')), 20000); }),
          ]).finally(() => clearTimeout(timer));
          cache[g.id] = { code, at: Date.now() };
          streak = 0;
          c.save();
        } catch (e) {
          // Several silent requests in a row mean the same as a limit: wait.
          const silent = /no reply|timed? ?out/i.test(e?.message || '') && ++streak >= 3;
          if (!isLimit(e) && !silent) failed++;
          else if (++pauses > MAX_PAUSES) { stopped = 'WhatsApp limit'; break; }
          else {
            await flush();
            await send(`⏸ WhatsApp limit reached at ${count}/${groups.length}. Continuing automatically in ${PAUSE / 60000} minutes. ${c.prefix}all stop cancels.`);
            streak = 0;
            for (let t = 0; t < PAUSE / 5000 && !halted(); t++) await sleep(5000);
            i--; // try this group again
          }
          await sleep(8000);
          continue;
        }
        await sleep(8000 + Math.random() * 4000);
      }
      lines.push(`*${++count}. ${g.subject || 'Group'}*\nhttps://chat.whatsapp.com/${cache[g.id].code}`);
      if (lines.length >= 10) await flush(); // show progress while collecting
    }
    await flush();
    await send(`✅ ${count}/${groups.length} links listed.${failed ? ` Not allowed or failed: ${failed}.` : ''}${stopped ? ` Stopped early (${stopped}). Run the command again later; saved links are kept.` : ''}`);
  } finally {
    c.session.locks.delete('adminlinks');
  }
}});
