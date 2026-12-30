// Tool mentions: when a post names one of the store's tools, pin a reaction (and an optional text) after a safe delay.
// Each post is handled after the chosen delay, and actions from one WhatsApp are spaced out to avoid bursts.
const D = require('./db');
const store = require('./store');

const MIN_DELAY_SEC = 3;         // never react sooner than this
const SPACING_MS = 3000;         // between two actions from the same WhatsApp
const RETRY_MS = 15000;          // if WhatsApp is reconnecting, try again
const TEXT_COOLDOWN_MS = 60000;  // same text, same chat: at most once a minute
const MAX_PENDING = 50;          // drop extras instead of building a long backlog
const queues = new Map();        // session id -> pending state; survives reconnects

// Common tool names that are watched even before they are added to the store.
const COMMON = ['unlock tool', 'umt pro', 'cm2', 'hydra tool', 'z3x', 'eft pro', 'miracle box', 'chimera tool', 'sp flash tool', 'tsm', 'dft'];
// Words like these in a saved entry are ignored, so "Dft need" also matches a plain "Dft".
const FILLER = new Set(['need', 'needed', 'want', 'chahiye', 'chahye', 'available', 'rent']);

// Only short requests get a mention. Long lists and "available / for sale" adverts are ignored.
const ADVERT = /\b(available|availabel|avail|in stock|for sale)\b/i;
function isRequest(body, maxChars) {
  const t = String(body).trim().replace(/[ \t]+/g, ' ');
  if ([...t].length > maxChars || t.split(/\n+/).length > 2) return false;
  return !ADVERT.test(t) || /[?؟]/.test(t); // "DFT available?" is a question, so it still counts
}

const defaults = () => ({ maxChars: 20, sendReply: false, includeCommon: true, on: true, reactSec: 3, emoji: '📥', includeTools: true, text: '', items: [] });

function clean(v) {
  const o = { ...defaults(), ...(v && typeof v === 'object' ? v : {}) };
  return {
    on: !!o.on,
    maxChars: Math.max(5, Math.min(100, Math.floor(+o.maxChars) || 20)),
    sendReply: !!o.sendReply,
    reactSec: Math.max(MIN_DELAY_SEC, Math.min(300, Math.floor(+o.reactSec) || MIN_DELAY_SEC)),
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
  const own = cfg.items.find(i => i.words.split(/[,\n]/).some(w => hasPhrase(body, words(w).filter(x => !FILLER.has(x)).join(' '))));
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

// The session object is replaced after a reconnect, so always look up the current one.
const current = session => require('./session').get(session.id) || session;

async function deliver(session, send) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const live = current(session);
    if ((live.restrictedUntil || 0) > Date.now()) return false;
    try {
      if (!live.sock) throw new Error('not connected');
      await send(live.sock);
      return true;
    } catch (e) {
      console.error('[mentions]', e?.message || e);
      if (!attempt) await wait(RETRY_MS);
    }
  }
  return false;
}

function onPost(session, m, adminId, body) {
  const cfg = clean(store.load(session.id).toolMentions);
  if (!cfg.on || !body || !isRequest(body, cfg.maxChars)) return false;
  const hit = match(cfg, adminId, body);
  if (!hit) return false;
  if (!queues.has(session.id)) queues.set(session.id, { size: 0, next: 0, sentAt: new Map() });
  const q = queues.get(session.id);
  if (q.size >= MAX_PENDING) return false;
  q.size++;
  const chat = m.key.remoteJid;
  const due = Math.max(Date.now() + cfg.reactSec * 1000 + Math.random() * 500, q.next);
  q.next = due + SPACING_MS;
  (async () => {
    await wait(due - Date.now());
    const live = clean(store.load(session.id).toolMentions);
    if (!live.on) return;
    if (hit.emoji) await deliver(session, sock => sock.sendMessage(chat, { react: { text: hit.emoji, key: m.key } }));
    const k = chat + '|' + hit.key;
    if (live.sendReply && hit.text && !m.key.fromMe && Date.now() - (q.sentAt.get(k) || 0) > TEXT_COOLDOWN_MS) {
      q.sentAt.set(k, Date.now());
      if (q.sentAt.size > 500) q.sentAt.delete(q.sentAt.keys().next().value);
      await wait(2000);
      await deliver(session, sock => sock.sendMessage(chat, { text: hit.text }, { quoted: m }));
    }
  })().catch(e => console.error('[mentions]', e?.message || e)).finally(() => { q.size--; });
  return true;
}

module.exports = { isRequest, onPost, clean, match, hasPhrase, toolName };
