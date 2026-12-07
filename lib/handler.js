const config = require('../config');
const store = require('./store');
const D = require('./db');
const { find } = require('./commands');

const num = j => (j || '').split('@')[0].split(':')[0];
const metaCache = new Map();

function unwrap(msg) {
  let x = msg;
  for (let i = 0; i < 5; i++) {
    const n = x?.ephemeralMessage?.message || x?.viewOnceMessage?.message || x?.viewOnceMessageV2?.message ||
      x?.documentWithCaptionMessage?.message || x?.editedMessage?.message?.protocolMessage?.editedMessage;
    if (!n) break; x = n;
  }
  return x || {};
}
const getText = x => x.conversation || x.extendedTextMessage?.text || x.imageMessage?.caption ||
  x.videoMessage?.caption || x.buttonsResponseMessage?.selectedButtonId ||
  x.listResponseMessage?.singleSelectReply?.selectedRowId || '';

async function groupMeta(sock, jid) {
  const c = metaCache.get(jid);
  if (c && Date.now() - c.t < 60000) return c.m;
  const m = await sock.groupMetadata(jid);
  metaCache.set(jid, { t: Date.now(), m });
  return m;
}

async function handleMessage(session, m, B) {
  const { sock, id } = session;
  if (!m.message || m.key.remoteJid === 'status@broadcast') return;
  if (session.sent.has(m.key.id)) return;                 // ignore the bot's own replies
  const x = unwrap(m.message);
  const text = getText(x).trim();
  const from = m.key.remoteJid;
  const isGroup = from.endsWith('@g.us');
  const own = sock.user?.id;
  const sender = m.key.fromMe ? own : (isGroup ? (m.key.participant || m.participant) : from);
  const settings = store.load(id);
  // Subscription gate: the bot only works while its admin's rental is active.
  const admin = D.adminBySession(id);
  if (!admin || !D.isActive(admin)) {
    if (text.startsWith(settings.prefix) && !m.key.fromMe && Date.now() - (session.cool.get('exp' + from) || 0) > 3600e3) {
      session.cool.set('exp' + from, Date.now());
      await sock.sendMessage(from, { text: '⚠️ Is bot ki subscription khatam ho chuki hai. Owner se rabta karein.' }, { quoted: m });
    }
    return;
  }
  const isOwner = !!m.key.fromMe || num(sender) === num(own) || num(sender) === num(sock.user?.lid) ||
    config.OWNER_NUMBERS.includes(num(sender));
  const reply = (t, extra = {}) => sock.sendMessage(from, { text: t, ...extra }, { quoted: m });

  // ----- auto reply (private chats, keyword match) -----
  if (!isGroup && !m.key.fromMe && settings.autoreply.on && text && !text.startsWith(settings.prefix)) {
    const low = text.toLowerCase();
    const rule = settings.autoreply.rules.find(r => low.includes(r.k));
    if (rule) {
      const key = from + rule.k, last = session.cool.get(key) || 0;
      if (Date.now() - last > 30000) { session.cool.set(key, Date.now()); return reply(rule.v); }
    }
  }

  // ----- anti-link -----
  if (isGroup && settings.antilink[from] && /chat\.whatsapp\.com\/\w+/i.test(text) && !m.key.fromMe) {
    try {
      const meta = await groupMeta(sock, from);
      const admins = meta.participants.filter(p => p.admin).flatMap(p => [p.id, p.phoneNumber, p.lid]).map(num);
      const botAdmin = admins.includes(num(own)) || admins.includes(num(sock.user?.lid));
      if (botAdmin && !admins.includes(num(sender))) {
        await sock.sendMessage(from, { delete: m.key });
        await sock.groupParticipantsUpdate(from, [sender], 'remove');
        return;
      }
    } catch {}
  }

  // ----- command parsing -----
  const prefix = settings.prefix;
  if (!text.startsWith(prefix)) return;
  const [name, ...args] = text.slice(prefix.length).trim().split(/\s+/);
  const c = find((name || '').toLowerCase());
  if (!c) return;
  if (settings.mode === 'private' && !isOwner) return;

  const ci = Object.values(x).find(v => v && typeof v === 'object' && v.contextInfo)?.contextInfo || {};
  let _gm;
  const ctx = {
    sock, B, m, from, sender, admin, isGroup, isOwner, text, args, q: args.join(' '), prefix, settings, session,
    reply, save: () => store.save(id), num,
    react: e => sock.sendMessage(from, { react: { text: e, key: m.key } }),
    mentioned: ci.mentionedJid || [],
    quotedSender: ci.participant,
    // target user: @mention > replied message > number in args
    target() {
      if (ci.mentionedJid?.length) return ci.mentionedJid[0];
      if (ci.participant) return ci.participant;
      const n = (args[0] || '').replace(/\D/g, '');
      return n.length > 6 ? n + '@s.whatsapp.net' : null;
    },
    async meta() { return _gm ||= await groupMeta(sock, from); },
    async media(types = ['imageMessage', 'videoMessage', 'stickerMessage']) {
      let msg = null, key = m.key;
      for (const t of types) if (x[t]) { msg = m.message; break; }
      if (!msg && ci.quotedMessage) {
        const qm = unwrap(ci.quotedMessage);
        if (types.some(t => qm[t])) { msg = ci.quotedMessage; key = { remoteJid: from, id: ci.stanzaId, participant: ci.participant }; }
      }
      if (!msg) return null;
      const inner = unwrap(msg);
      const type = types.find(t => inner[t]);
      const buffer = await B.downloadMediaMessage({ key, message: msg }, 'buffer', {},
        { logger: session.logger, reuploadRequest: sock.updateMediaMessage });
      return { buffer, type, mime: inner[type].mimetype };
    },
  };

  try {
    if (c.owner && !isOwner) return reply('⛔ Yeh command sirf owner ke liye hai.');
    if (c.group && !isGroup) return reply('👥 Yeh command sirf group mein chalta hai.');
    if (c.admin || c.botAdmin) {
      const meta = await ctx.meta();
      const admins = meta.participants.filter(p => p.admin).flatMap(p => [p.id, p.phoneNumber, p.lid]).filter(Boolean).map(num);
      if (c.admin && !isOwner && !admins.includes(num(sender))) return reply('⛔ Sirf group admin yeh use kar sakta hai.');
      if (c.botAdmin && !admins.includes(num(own)) && !admins.includes(num(sock.user?.lid)))
        return reply('🤖 Pehle mujhe (is number ko) group admin banayein.');
    }
    await c.run(ctx);
  } catch (e) {
    console.error(`[${id}] ${name}:`, e);
    reply('❌ Error: ' + (e.message || e));
  }
}

async function handleGroupUpdate(session, ev) {
  const { sock, id } = session;
  const settings = store.load(id);
  if (!settings.welcome[ev.id]) return;
  if (!['add', 'remove'].includes(ev.action)) return;
  const meta = await groupMeta(sock, ev.id).catch(() => null);
  for (const p of ev.participants) {
    const jid = typeof p === 'string' ? p : p.id;
    const t = ev.action === 'add'
      ? `👋 Welcome @${num(jid)} to *${meta?.subject || 'the group'}*!`
      : `😢 @${num(jid)} left the group.`;
    sock.sendMessage(ev.id, { text: t, mentions: [jid] }).catch(() => {});
  }
}

module.exports = { handleMessage, handleGroupUpdate, num };
