// Tool mentions: when a post names one of the store's tools, pin a reaction (and an optional text) after a safe delay.
// One queue per linked WhatsApp, with a gap between actions, to avoid bursts.
const D = require('./db');
const store = require('./store');

const MIN_GAP_SEC = 10;          // never faster than this
const TEXT_COOLDOWN_MS = 60000;  // same text, same chat: at most once a minute
const MAX_QUEUE = 20;            // drop extras instead of building a long backlog

// Common tool names that are watched even before they are added to the store.
const COMMON = ['unlock tool', 'umt pro', 'cm2', 'hydra tool', 'z3x', 'eft pro', 'miracle box', 'chimera tool', 'sp flash tool'];

const defaults = () => ({ includeCommon: true, on: true, delaySec: 10, emoji: '📥', includeTools: true, text: '', items: [] });

function clean(v) {
  const o = { ...defaults(), ...(v && typeof v === 'object' ? v : {}) };
  return {
    on: !!o.on,
    delaySec: Math.max(MIN_GAP_SEC, Math.min(300, Math.floor(+o.delaySec) || MIN_GAP_SEC)),
    emoji: String(o.emoji || '').trim().slice(0, 8),
    includeTools: !!o.includeTools,
    includeCommon: !!o.includeCommon,
    text: String(o.text || '').slice(0, 1000),
    items: (Array.isArray(o.items) ? o.items : []).slice(0, 100).map(i => ({
      words: String(i?.words || '').slice(0, 300),
      emoji: String(i?.emoji || '').trim().slice(0, 8),
      text: String(i?.text || '').slice(0, 1000),
    })).filter(i => i.words.trim()),
  };
}

// Capitals, spaces and dashes never matter: "Unlock Tool", "unlocktool" and "UNLOCK-TOOL" are the same.
// Names of 7+ characters also forgive one wrong, missing or extra letter ("unlok tool").
const words = v => String(v).normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];

function oneEditApart(a, b) {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  const skipA = a.length >= b.length ? 1 : 0, skipB = b.length >= a.length ? 1 : 0;
  return a.slice(i + skipA) === b.slice(i + skipB);
}

function hasPhrase(body, phrase) {
  const target = words(phrase).join('');
  if (target.length < 3) return false;
  const w = words(body);
  for (let i = 0; i < w.length; i++) {
    let joined = '';
    for (let j = i; j < w.length && joined.length <= target.length; j++) {
      joined += w[j];
      if (joined === target || (target.length >= 7 && oneEditApart(joined, target))) return true;
    }
  }
  return false;
}

const toolName = name => String(name)
  .replace(/\(.*?\)|\[.*?\]/g, ' ')
  .replace(/\b\d+\s*(hours?|hrs?|days?|months?|years?|h|d)\b/gi, ' ')
  .split(/\s[–—|-]\s/)[0]
  .replace(/\b(license|licence|rent|rental)\b/gi, ' ')
  .trim();

function match(cfg, adminId, body) {
  const own = cfg.items.find(i => i.words.split(',').some(w => hasPhrase(body, w.trim())));
  if (own) return { key: own.words, emoji: own.emoji || cfg.emoji, text: own.text };
  if (cfg.includeTools) {
    const tools = D.db.prepare('SELECT name FROM products WHERE admin_id=? AND active=1').all(adminId);
    const hit = tools.map(t => toolName(t.name)).find(n => n && hasPhrase(body, n));
    if (hit) return { key: hit.toLowerCase(), emoji: cfg.emoji, text: cfg.text };
  }
  const common = cfg.includeCommon && COMMON.find(n => hasPhrase(body, n));
  return common ? { key: common, emoji: cfg.emoji, text: '' } : null;
}

const wait = ms => new Promise(r => setTimeout(r, ms));

function onPost(session, m, adminId, body) {
  const cfg = clean(store.load(session.id).toolMentions);
  if (!cfg.on || !body) return false;
  const hit = match(cfg, adminId, body);
  if (!hit) return false;
  const q = session.mentionQueue ||= { size: 0, tail: Promise.resolve(), sentAt: new Map() };
  if (q.size >= MAX_QUEUE) return false;
  q.size++;
  const chat = m.key.remoteJid;
  q.tail = q.tail.then(async () => {
    await wait(cfg.delaySec * 1000 + Math.random() * 3000);
    const live = clean(store.load(session.id).toolMentions);
    if (!live.on || !session.sock || (session.restrictedUntil || 0) > Date.now()) return;
    if (hit.emoji) await session.sock.sendMessage(chat, { react: { text: hit.emoji, key: m.key } });
    const k = chat + '|' + hit.key;
    if (hit.text && !m.key.fromMe && Date.now() - (q.sentAt.get(k) || 0) > TEXT_COOLDOWN_MS) {
      q.sentAt.set(k, Date.now());
      if (q.sentAt.size > 500) q.sentAt.delete(q.sentAt.keys().next().value);
      await wait(2000);
      await session.sock.sendMessage(chat, { text: hit.text }, { quoted: m });
    }
  }).catch(e => console.error('[mentions]', e?.message || e)).finally(() => { q.size--; });
  return true;
}

module.exports = { onPost, clean, match, hasPhrase, toolName };
