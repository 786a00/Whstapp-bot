// Tool mentions: when a post names one of the store's tools, pin a reaction (and an optional text) after a safe delay.
// One queue per linked WhatsApp, with a gap between actions, to avoid bursts.
const D = require('./db');
const store = require('./store');

const MIN_GAP_SEC = 10;          // never faster than this
const TEXT_COOLDOWN_MS = 60000;  // same text, same chat: at most once a minute
const MAX_QUEUE = 20;            // drop extras instead of building a long backlog

const defaults = () => ({ on: false, delaySec: 10, emoji: '📥', includeTools: true, text: '', items: [] });

function clean(v) {
  const o = { ...defaults(), ...(v && typeof v === 'object' ? v : {}) };
  return {
    on: !!o.on,
    delaySec: Math.max(MIN_GAP_SEC, Math.min(300, Math.floor(+o.delaySec) || MIN_GAP_SEC)),
    emoji: String(o.emoji || '').trim().slice(0, 8),
    includeTools: !!o.includeTools,
    text: String(o.text || '').slice(0, 1000),
    items: (Array.isArray(o.items) ? o.items : []).slice(0, 100).map(i => ({
      words: String(i?.words || '').slice(0, 300),
      emoji: String(i?.emoji || '').trim().slice(0, 8),
      text: String(i?.text || '').slice(0, 1000),
    })).filter(i => i.words.trim()),
  };
}

// "Unlock Tool – 6 Hours" matches "unlock tool", "UnlockTool" and "unlock-tool".
function hasPhrase(body, phrase) {
  const parts = String(phrase).toLowerCase().split(/[\s\-_]+/).filter(Boolean)
    .map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (parts.join('').length < 3) return false;
  return new RegExp(`(^|[^\\p{L}\\p{N}])${parts.join('[\\s\\-_]*')}($|[^\\p{L}\\p{N}])`, 'iu').test(body);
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
  if (!cfg.includeTools) return null;
  const tools = D.db.prepare('SELECT name FROM products WHERE admin_id=? AND active=1').all(adminId);
  const hit = tools.map(t => toolName(t.name)).find(n => n && hasPhrase(body, n));
  return hit ? { key: hit.toLowerCase(), emoji: cfg.emoji, text: cfg.text } : null;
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
