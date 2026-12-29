// .post: send one post to every group, silently mentioning all members.
// Runs in the background, one group at a time, with a gap, so the server stays responsive.
const GAP_MS = 10000;
const jobs = new Map(); // session id -> job

const num = j => (j || '').split('@')[0].split(':')[0];
const wait = ms => new Promise(r => setTimeout(r, ms));

function status(id) {
  const j = jobs.get(id);
  if (!j) return null;
  const { total, sent, failed, skipped, running, stopped, note } = j;
  return { total, sent, failed, skipped, running, stopped, note };
}

function stop(id) {
  const j = jobs.get(id);
  if (!j?.running) return false;
  j.stopped = true;
  return true;
}

// content: { text } or { image | video | document, caption, ... }
async function start(session, content, onDone) {
  if (jobs.get(session.id)?.running) throw new Error('A post is already being sent. Wait for it or stop it first.');
  const sock = session.sock;
  if (!sock) throw new Error('Link WhatsApp first.');
  const job = { total: 0, sent: 0, failed: 0, skipped: 0, running: true, stopped: false, note: '' };
  jobs.set(session.id, job);
  let groups;
  try {
    const mine = new Set([num(sock.user?.id), num(sock.user?.lid)].filter(Boolean));
    groups = Object.entries(await sock.groupFetchAllParticipating()).filter(([, g]) => {
      if (g.isCommunity) return false; // the community shell itself cannot be posted in
      const admin = (g.participants || []).some(p => p.admin && [p.id, p.phoneNumber, p.lid].filter(Boolean).map(num).some(n => mine.has(n)));
      if (g.announce && !admin) { job.skipped++; return false; } // only admins may write there
      g.mentionIds = (g.participants || []).map(p => p.id).filter(p => p && !mine.has(num(p)));
      return true;
    });
    job.total = groups.length;
  } catch (e) {
    job.running = false;
    throw e;
  }

  (async () => {
    for (let i = 0; i < groups.length && !job.stopped; i++) {
      if (i) await wait(GAP_MS + Math.random() * 3000);
      if (job.stopped) break;
      if (((require('./session').get(session.id) || session).restrictedUntil || 0) > Date.now()) { job.note = 'Stopped: WhatsApp restricted this number.'; break; }
      const [jid, g] = groups[i];
      const live = require('./session').get(session.id) || session; // follow reconnects
      try {
        if (!live.sock) throw new Error('disconnected');
        await live.sock.sendMessage(jid, { ...content, mentions: g.mentionIds });
        job.sent++;
      } catch (e) {
        job.failed++;
        console.error('[post]', jid, e?.message || e);
      }
    }
  })().finally(() => { job.running = false; onDone?.(status(session.id)); });

  return status(session.id);
}

module.exports = { start, stop, status, GAP_MS };
