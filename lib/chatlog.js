// Saves the linked account's own chats (when switched on) and exports one chat as a WhatsApp-style HTML page.
// Kept outside sessions/ so chat text never goes into the platform backup.
const fs = require('fs'), path = require('path');
const config = require('../config');
const store = require('./store');

const MAX_BYTES = 8 * 1024 * 1024; // per chat; the oldest half is dropped when full
const root = id => path.join(config.DATA_DIR, 'chatlogs', String(id));
const safe = jid => String(jid).replace(/[^\w.@-]/g, '_');
const file = (id, jid) => path.join(root(id), safe(jid) + '.jsonl');
const num = j => (j || '').split('@')[0].split(':')[0];
const phoneOf = (...jids) => num(jids.find(j => /@s\.whatsapp\.net$/.test(j || '')));
const LABELS = { imageMessage: '📷 Photo', videoMessage: '🎥 Video', audioMessage: '🎤 Audio', documentMessage: '📄 Document', stickerMessage: 'Sticker', contactMessage: '👤 Contact', locationMessage: '📍 Location', pollCreationMessage: '📊 Poll', pollCreationMessageV3: '📊 Poll' };

function append(id, jid, row) {
  fs.mkdirSync(root(id), { recursive: true });
  const f = file(id, jid);
  try {
    if (fs.statSync(f).size > MAX_BYTES) {
      const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);
      fs.writeFileSync(f, lines.slice(lines.length >> 1).join('\n') + '\n');
    }
  } catch {}
  fs.appendFileSync(f, JSON.stringify(row) + '\n');
}

function record(session, m) {
  if (!store.load(session.id).chatSave) return;
  const jid = m?.key?.remoteJid;
  if (!m?.message || !jid || !/@(g\.us|s\.whatsapp\.net|lid)$/.test(jid)) return;
  let msg = m.message.deviceSentMessage?.message || m.message;

  const p = msg.protocolMessage;
  if (p) { // "delete for everyone" and edits also apply to the saved copy
    if (p.key?.id && (p.type === 0 || p.type === 'REVOKE')) append(session.id, jid, { del: p.key.id });
    const e = p.editedMessage;
    const text = e?.conversation || e?.extendedTextMessage?.text;
    if (p.key?.id && text) append(session.id, jid, { edit: p.key.id, text });
    return;
  }
  // Disappearing and view-once messages are meant to vanish, so they are never saved.
  if (msg.ephemeralMessage || msg.viewOnceMessage || msg.viewOnceMessageV2 || msg.viewOnceMessageV2Extension) return;
  if (msg.documentWithCaptionMessage) msg = msg.documentWithCaptionMessage.message;
  const type = Object.keys(LABELS).find(k => msg[k]);
  const body = msg[type] || msg.extendedTextMessage;
  if (body?.viewOnce || body?.contextInfo?.expiration > 0) return;
  const text = msg.conversation || msg.extendedTextMessage?.text || body?.caption || '';
  if (!type && !text) return;

  const group = jid.endsWith('@g.us');
  const k = m.key;
  const phone = group ? phoneOf(k.participantAlt, k.participant) : phoneOf(k.remoteJidAlt, jid);
  const q = body?.contextInfo?.quotedMessage;
  append(session.id, jid, {
    id: k.id,
    t: Number(m.messageTimestamp?.low ?? m.messageTimestamp ?? 0) * 1000 || Date.now(),
    me: !!k.fromMe,
    phone,
    name: k.fromMe ? '' : String(m.pushName || '').slice(0, 60),
    media: type ? LABELS[type] + (msg.documentMessage?.fileName ? `: ${msg.documentMessage.fileName}` : '') : '',
    text,
    quote: q ? String(q.conversation || q.extendedTextMessage?.text || q.imageMessage?.caption || 'Media').slice(0, 200) : '',
  });
}

function read(id, jid) {
  const rows = new Map();
  let data = '';
  try { data = fs.readFileSync(file(id, jid), 'utf8'); } catch { return []; }
  for (const line of data.split('\n')) {
    if (!line) continue;
    let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.del) rows.delete(r.del);
    else if (r.edit) { if (rows.has(r.edit)) rows.get(r.edit).text = r.text; }
    else rows.set(r.id, r);
  }
  return [...rows.values()].sort((a, b) => a.t - b.t);
}

function list(id) {
  let names = [];
  try { names = fs.readdirSync(root(id)).filter(f => f.endsWith('.jsonl')); } catch {}
  return names.map(f => {
    const jid = f.slice(0, -6);
    const rows = read(id, jid);
    if (!rows.length) return null;
    const other = [...rows].reverse().find(r => !r.me);
    const title = jid.endsWith('@g.us') ? 'Group ' + num(jid) : other ? [other.name, other.phone && '+' + other.phone].filter(Boolean).join(' ') : '+' + num(jid);
    return { jid, title: title || jid, count: rows.length, last: rows[rows.length - 1].t };
  }).filter(Boolean).sort((a, b) => b.last - a.last);
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const linkify = s => esc(s).replace(/https?:\/\/[^\s<]+/g, u => `<a href="${u}" rel="noopener noreferrer" target="_blank">${u}</a>`);
const zone = process.env.TZ_NAME || 'Asia/Karachi';
const day = t => new Date(t).toLocaleDateString('en-GB', { timeZone: zone, day: 'numeric', month: 'long', year: 'numeric' });
const clock = t => new Date(t).toLocaleTimeString('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).toLowerCase();
const COLORS = ['#c4185c', '#1f7a5a', '#a05a00', '#5b4bc4', '#0b6e99', '#b3261e'];

function toHtml(title, rows) {
  let lastDay = '';
  const body = rows.map(r => {
    const d = day(r.t);
    const head = d !== lastDay ? `<div class="day">${esc(lastDay = d)}</div>` : '';
    const color = COLORS[[...String(r.phone || r.name)].reduce((n, c) => n + c.charCodeAt(0), 0) % COLORS.length];
    const who = r.me ? '' : `<div class="who" style="color:${color}">${esc(r.name ? '~ ' + r.name : '')} <span>${r.phone ? '+' + esc(r.phone) : ''}</span></div>`;
    return `${head}<div class="msg ${r.me ? 'me' : ''}">${who}${r.quote ? `<div class="quote">${esc(r.quote)}</div>` : ''}${r.media ? `<div class="media">${esc(r.media)}</div>` : ''}${linkify(r.text)}<span class="time">${clock(r.t)}</span></div>`;
  }).join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
body{margin:0;background:#efeae2;font:15px/1.4 system-ui,sans-serif;color:#111}
header{position:sticky;top:0;background:#008069;color:#fff;padding:14px 16px;font-weight:600}
main{max-width:760px;margin:auto;padding:12px;display:flex;flex-direction:column;gap:6px}
.day{align-self:center;background:#fff;border-radius:8px;padding:4px 12px;font-size:12.5px;color:#555;margin:8px}
.msg{align-self:flex-start;max-width:82%;background:#fff;border-radius:10px;padding:6px 10px;white-space:pre-wrap;overflow-wrap:anywhere}
.me{align-self:flex-end;background:#d9fdd3}.who{font-weight:600;font-size:13px}.who span{color:#777;font-weight:400}
.quote{border-left:4px solid #06cf9c;background:#0000000a;border-radius:6px;padding:4px 8px;margin:2px 0;font-size:13px;color:#555}
.media{color:#555;font-style:italic}.time{float:right;font-size:11px;color:#777;margin:6px 0 0 10px}a{color:#027eb5}
</style></head><body><header>${esc(title)} · ${rows.length} messages</header><main>
${body}
</main></body></html>`;
}

const clear = id => fs.rmSync(root(id), { recursive: true, force: true });

module.exports = { record, read, list, toHtml, clear };
