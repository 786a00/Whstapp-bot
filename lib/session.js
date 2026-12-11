// One WhatsApp connection per user. Login = QR code or pairing code. No API keys.
const fs = require('fs'), path = require('path');
const pino = require('pino');
const QRCode = require('qrcode');
const config = require('../config');
const store = require('./store');
const { handleMessage, handleGroupUpdate } = require('./handler');

const sessions = new Map();
let B;
async function baileys() {
  if (B) return B;
  const mod = await import('@whiskeysockets/baileys');
  const d = typeof mod.default === 'object' ? mod.default : {};
  B = { ...d, ...mod, makeWASocket: typeof mod.default === 'function' ? mod.default : (d.makeWASocket || mod.makeWASocket) };
  return B;
}

async function start(id, phone, tries = 0) {
  const old = sessions.get(id);
  if (old && !['closed', 'loggedout'].includes(old.state)) return old;
  const b = await baileys();
  const logger = pino({ level: 'silent' });
  const authDir = path.join(store.dir(id), 'auth');
  const { state, saveCreds } = await b.useMultiFileAuthState(authDir);
  const { version } = await b.fetchLatestBaileysVersion().catch(() => ({}));
  const sock = b.makeWASocket({
    version, logger, printQRInTerminal: false, markOnlineOnConnect: false,
    browser: b.Browsers.ubuntu('Chrome'),
    auth: { creds: state.creds, keys: b.makeCacheableSignalKeyStore(state.keys, logger) },
  });
  const s = { id, sock, logger, state: 'connecting', qr: null, code: null, phone: phone || null,
              number: null, sent: new Set(), cool: new Map(), error: null, tries };
  sessions.set(id, s);

  // remember ids of messages the bot sends so it never reacts to its own replies
  const send = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...a) => { const r = await send(...a); if (r?.key?.id) { s.sent.add(r.key.id); if (s.sent.size > 500) s.sent.delete(s.sent.values().next().value); } return r; };

  sock.ev.on('creds.update', saveCreds);
  sock.ev.on('connection.update', async u => {
    const { connection, lastDisconnect, qr } = u;
    if (qr) {
      if (s.phone && !state.creds.registered) {
        if (!s.code) try { s.code = await sock.requestPairingCode(s.phone); s.state = 'pairing'; } catch (e) { s.error = e.message; }
      } else { s.qr = await QRCode.toDataURL(qr, { margin: 1, width: 300 }); s.state = 'qr'; }
    }
    if (connection === 'open') {
      s.state = 'connected'; s.qr = s.code = s.error = null; s.tries = 0;
      s.number = (sock.user?.id || '').split(':')[0].split('@')[0];
      console.log(`[${id}] connected: ${s.number}`);
    }
    if (connection === 'close') {
      const status = lastDisconnect?.error?.output?.statusCode;
      if (status === b.DisconnectReason.loggedOut) { sessions.delete(id); s.state = 'loggedout'; store.remove(id); return; }
      // Unfinished login (QR never scanned): give up after a few tries instead of retrying forever.
      if (!state.creds.registered && s.tries >= 5) { sessions.delete(id); s.state = 'expired'; return; }
      // Keep the entry (state 'closed') so the panel can show "reconnecting" instead of "disconnected".
      s.state = 'closed'; s.qr = s.code = null;
      setTimeout(() => { if (sessions.get(id) === s) start(id, s.phone, s.tries + 1).catch(console.error); }, Math.min(30000, 3000 * (s.tries + 1)));
    }
  });
  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const m of messages) handleMessage(s, m, b).catch(e => console.error(`[${id}]`, e));
  });
  sock.ev.on('group-participants.update', ev => handleGroupUpdate(s, ev).catch(() => {}));
  return s;
}

async function logout(id) {
  const s = sessions.get(id);
  if (s) { sessions.delete(id); try { await s.sock.logout(); } catch {} try { s.sock.end(undefined); } catch {} }
  store.remove(id);
}

async function restoreAll() {
  const root = path.join(config.DATA_DIR, 'sessions');
  if (!fs.existsSync(root)) return;
  for (const id of fs.readdirSync(root)) {
    if (fs.existsSync(path.join(root, id, 'auth', 'creds.json'))) start(id).catch(console.error);
  }
}

const get = id => sessions.get(id);
const count = () => sessions.size;
module.exports = { start, logout, restoreAll, get, count, sessions };
