// One WhatsApp connection per user. Login = QR code or pairing code. No API keys.
const fs = require('fs'), path = require('path');
const pino = require('pino');
const QRCode = require('qrcode');
const config = require('../config');
const D = require('./db');
const store = require('./store');
const { handleMessage, handleGroupUpdate } = require('./handler');

const sessions = new Map();
const lastStatus = new Map();
const inFlight = new Map();
const seqs = new Map();

let B;
let verCache = { version: null, at: 0 };
let forceVerRefresh = false;

async function baileys() {
  if (B) return B;
  const mod = await import('@whiskeysockets/baileys');
  const d = typeof mod.default === 'object' ? mod.default : {};
  B = { ...d, ...mod, makeWASocket: typeof mod.default === 'function' ? mod.default : (d.makeWASocket || mod.makeWASocket) };
  return B;
}

function withTimeout(promise, ms) {
  let t;
  return Promise.race([
    promise,
    new Promise((_, rej) => { t = setTimeout(() => rej(new Error('timeout')), ms); }),
  ]).finally(() => clearTimeout(t));
}

async function getWaVersion(b, force = false) {
  const now = Date.now();
  if (!force && !forceVerRefresh && verCache.version && now - verCache.at < 6 * 3600e3) {
    return verCache.version;
  }
  forceVerRefresh = false;
  if (typeof b.fetchLatestWaWebVersion === 'function') {
    try {
      const res = await withTimeout(b.fetchLatestWaWebVersion({}), 5000);
      if (Array.isArray(res?.version) && res.version.length === 3 && res.isLatest !== false) {
        verCache = { version: res.version, at: now };
        return res.version;
      }
    } catch {}
  }
  if (typeof b.fetchLatestBaileysVersion === 'function') {
    try {
      const res = await withTimeout(b.fetchLatestBaileysVersion({}), 5000);
      if (Array.isArray(res?.version) && res.version.length === 3) {
        verCache = { version: res.version, at: now };
        return res.version;
      }
    } catch {}
  }
  return verCache.version || undefined;
}

const fixFileName = f => String(f || '').replace(/\//g, '__').replace(/:/g, '-');

function parseJsonSafe(raw, reviver) {
  try { return JSON.parse(raw, reviver); } catch { return null; }
}

// ACID SQLite auth state (with seamless migration from legacy auth/ JSON files).
async function useSqliteAuthState(id, b, legacyAuthDir) {
  if (!b.initAuthCreds || !b.BufferJSON) {
    return b.useMultiFileAuthState(legacyAuthDir);
  }
  let rawCreds = D.getAuth(id, 'creds');
  if (!rawCreds && legacyAuthDir) {
    const credsPath = path.join(legacyAuthDir, 'creds.json');
    if (fs.existsSync(credsPath)) {
      const fileRaw = fs.readFileSync(credsPath, 'utf8');
      const parsed = parseJsonSafe(fileRaw, b.BufferJSON.reviver);
      if (parsed && parsed.registered) {
        D.setAuth(id, 'creds', fileRaw);
        rawCreds = fileRaw;
      }
    }
  }
  const creds = (rawCreds && parseJsonSafe(rawCreds, b.BufferJSON.reviver)) || b.initAuthCreds();
  const saveCreds = () => {
    try {
      D.setAuth(id, 'creds', JSON.stringify(creds, b.BufferJSON.replacer));
    } catch (e) {
      console.error(`[${id}] saveCreds error:`, e.message);
    }
  };
  const keys = {
    get: async (type, ids) => {
      const data = {};
      for (const keyId of ids) {
        const fullKey = `${type}-${keyId}`;
        let raw = D.getAuth(id, fullKey);
        if (!raw && legacyAuthDir && fs.existsSync(legacyAuthDir)) {
          const legacyFile = path.join(legacyAuthDir, fixFileName(`${fullKey}.json`));
          if (fs.existsSync(legacyFile)) {
            try {
              const fileRaw = fs.readFileSync(legacyFile, 'utf8');
              if (parseJsonSafe(fileRaw, b.BufferJSON.reviver)) {
                D.setAuth(id, fullKey, fileRaw);
                raw = fileRaw;
              }
            } catch {}
          }
        }
        if (raw) {
          let value = parseJsonSafe(raw, b.BufferJSON.reviver);
          if (value !== null) {
            if (type === 'app-state-sync-key' && b.proto?.Message?.AppStateSyncKeyData) {
              value = b.proto.Message.AppStateSyncKeyData.fromObject(value);
            }
            data[keyId] = value;
          }
        }
      }
      return data;
    },
    set: async (data) => {
      D.writeAuthKeys(id, data, b.BufferJSON.replacer);
    },
    clear: async () => {
      D.clearAuth(id);
    },
    list: async function* (type) {
      for (const row of D.listAuthByType(id, type)) {
        let value = parseJsonSafe(row.value, b.BufferJSON.reviver);
        if (value !== null) {
          if (type === 'app-state-sync-key' && b.proto?.Message?.AppStateSyncKeyData) {
            value = b.proto.Message.AppStateSyncKeyData.fromObject(value);
          }
          yield [row.id, value];
        }
      }
    },
    listIds: async function* (type) {
      for (const row of D.listAuthByType(id, type)) {
        yield row.id;
      }
    },
  };
  return { state: { creds, keys }, saveCreds };
}

function hasCreds(id) {
  const raw = D.getAuth(id, 'creds');
  if (raw) {
    const c = parseJsonSafe(raw);
    if (c?.registered) return true;
  }
  const legacyPath = path.join(store.dir(id), 'auth', 'creds.json');
  if (fs.existsSync(legacyPath)) {
    const c = parseJsonSafe(fs.readFileSync(legacyPath, 'utf8'));
    if (c?.registered) return true;
  }
  return false;
}

function cleanupSock(sock) {
  if (!sock) return;
  try { sock.ev?.removeAllListeners?.('creds.update'); } catch {}
  try { sock.ev?.removeAllListeners?.('connection.update'); } catch {}
  try { sock.ev?.removeAllListeners?.('messages.upsert'); } catch {}
  try { sock.ev?.removeAllListeners?.('group-participants.update'); } catch {}
  try { sock.ws?.removeAllListeners?.('error'); } catch {}
  try { sock.end(undefined); } catch {}
}

function cacheMsg(map, key, message) {
  if (!key?.id || !message) return;
  const k = `${key.remoteJid || ''}:${key.id}:${key.fromMe ? '1' : '0'}`;
  map.set(k, message);
  if (map.size > 500) map.delete(map.keys().next().value);
}

function nextBackoff(tries) {
  return Math.min(60000, Math.round(2000 * Math.pow(1.5, Math.min(tries, 10))));
}

function start(id, phone = null, tries = 0, forceReconnect = false) {
  const prev = inFlight.get(id) || Promise.resolve();
  const job = prev.catch(() => {}).then(() => _start(id, phone, tries, forceReconnect));
  inFlight.set(id, job);
  job.finally(() => { if (inFlight.get(id) === job) inFlight.delete(id); });
  return job;
}

async function _start(id, phone = null, tries = 0, forceReconnect = false) {
  const old = sessions.get(id);
  if (old && !forceReconnect && ['connected', 'qr', 'pairing', 'connecting'].includes(old.state)) {
    return old;
  }
  if (old) {
    old.stale = true;
    clearTimeout(old.timer);
    clearInterval(old.watchdog);
    cleanupSock(old.sock);
  }
  const seq = (seqs.get(id) || 0) + 1;
  seqs.set(id, seq);
  lastStatus.delete(id);

  const logger = pino({ level: 'silent' });
  const s = {
    id, sock: null, logger, state: 'connecting', qr: null, code: null,
    phone: phone || null, number: old?.number || null, registered: old?.registered || false,
    sent: old?.sent || new Set(), cool: old?.cool || new Map(), msgCache: old?.msgCache || new Map(),
    error: null, tries, replacedTries: (forceReconnect && old) ? (old.replacedTries || 0) : 0,
    pairingPending: false, stale: false, stateAt: Date.now(), timer: null, watchdog: null,
  };
  sessions.set(id, s);

  const b = await baileys();
  if (seqs.get(id) !== seq || s.stale) return null;

  const authDir = path.join(store.dir(id), 'auth');
  const { state, saveCreds } = await useSqliteAuthState(id, b, authDir);
  if (seqs.get(id) !== seq || s.stale) return null;

  s.registered = !!state.creds?.registered;
  if (s.registered) s.phone = null;

  const version = await getWaVersion(b);
  if (seqs.get(id) !== seq || s.stale) return null;

  const sock = b.makeWASocket({
    version,
    logger,
    printQRInTerminal: false,
    markOnlineOnConnect: false,
    browser: b.Browsers?.ubuntu ? b.Browsers.ubuntu('Chrome') : ['Ubuntu', 'Chrome', '20.0.04'],
    auth: { creds: state.creds, keys: b.makeCacheableSignalKeyStore(state.keys, logger) },
    keepAliveIntervalMs: 25000,
    connectTimeoutMs: 60000,
    defaultQueryTimeoutMs: 60000,
    retryRequestDelayMs: 5000,
    maxMsgRetryCount: 3,
    syncFullHistory: false,
    shouldSyncHistoryMessage: ({ syncType }) => syncType !== b.proto?.HistorySync?.HistorySyncType?.FULL,
    generateHighQualityLinkPreview: false,
    getMessage: async key => s.msgCache.get(`${key.remoteJid || ''}:${key.id}:${key.fromMe ? '1' : '0'}`),
  });
  s.sock = sock;

  if (typeof sock.ws?.on === 'function') {
    sock.ws.on('error', err => console.error(`[${id}] ws error:`, err?.message || err));
  }

  // Remember IDs and bodies of messages sent by the bot so it ignores its own replies and supports Signal retries.
  const send = sock.sendMessage.bind(sock);
  sock.sendMessage = async (...a) => {
    const r = await send(...a);
    if (r?.key?.id) {
      s.sent.add(r.key.id);
      if (s.sent.size > 500) s.sent.delete(s.sent.values().next().value);
      cacheMsg(s.msgCache, r.key, r.message);
    }
    return r;
  };

  const scheduleReconnect = (delayMs, nextTries, nextPhone = null) => {
    if (seqs.get(id) !== seq || s.stale) return;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (sessions.get(id) === s && seqs.get(id) === seq && !s.stale) {
        start(id, nextPhone, nextTries, true).catch(console.error);
      }
    }, delayMs);
    if (typeof s.timer.unref === 'function') s.timer.unref();
  };

  // Watchdog: catches stalled handshakes or silently dead WebSockets that failed to emit 'close'.
  s.watchdog = setInterval(() => {
    if (seqs.get(id) !== seq || sessions.get(id) !== s || s.stale) {
      clearInterval(s.watchdog);
      return;
    }
    const age = Date.now() - s.stateAt;
    const wsClosed = sock.ws && (('isOpen' in sock.ws && !sock.ws.isOpen) || (typeof sock.ws.readyState === 'number' && sock.ws.readyState > 1));
    if (s.state === 'connecting' && age > 90000) {
      console.warn(`[${id}] handshake timed out, restarting socket`);
      clearInterval(s.watchdog);
      cleanupSock(sock);
      s.state = 'closed'; s.stateAt = Date.now(); s.error = 'Connection timed out, retrying…';
      scheduleReconnect(3000, s.tries + 1, s.registered ? null : s.phone);
    } else if (s.state === 'connected' && wsClosed) {
      console.warn(`[${id}] silent socket close detected, reconnecting`);
      clearInterval(s.watchdog);
      cleanupSock(sock);
      s.state = 'closed'; s.stateAt = Date.now(); s.qr = s.code = null; s.error = 'Connection lost, reconnecting…';
      scheduleReconnect(2000, 0, null);
    }
  }, 30000);
  if (typeof s.watchdog.unref === 'function') s.watchdog.unref();

  sock.ev.on('creds.update', () => {
    s.registered = !!state.creds?.registered;
    Promise.resolve(saveCreds()).catch(e => console.error(`[${id}] saveCreds error:`, e.message));
  });

  sock.ev.on('connection.update', async u => {
    if (seqs.get(id) !== seq || s.stale) return;
    const { connection, lastDisconnect, qr } = u;
    s.stateAt = Date.now();
    s.registered = !!state.creds?.registered;

    if (qr) {
      if (s.phone && !s.registered) {
        if (!s.code && !s.pairingPending) {
          s.pairingPending = true;
          try {
            const code = await sock.requestPairingCode(s.phone);
            if (seqs.get(id) === seq && !s.stale) {
              s.code = code; s.state = 'pairing'; s.error = null;
            }
          } catch (e) {
            if (seqs.get(id) === seq && !s.stale) s.error = e.message;
          } finally {
            s.pairingPending = false;
          }
        }
      } else if (!s.registered) {
        try {
          s.qr = await QRCode.toDataURL(qr, { margin: 1, width: 300 });
          s.state = 'qr'; s.error = null;
        } catch (e) { s.error = e.message; }
      }
    }

    if (connection === 'open') {
      s.state = 'connected'; s.qr = s.code = s.error = null; s.phone = null;
      s.tries = 0; s.replacedTries = 0; s.registered = true;
      s.number = (sock.user?.id || '').split(':')[0].split('@')[0];
      console.log(`[${id}] connected: ${s.number}`);
      D.logActivity({ sessionId: id, type: 'wa_connect', title: 'WhatsApp Bot Connected', detail: `+${s.number}`, actor: `+${s.number}` });
    }

    if (connection === 'close') {
      clearInterval(s.watchdog);
      cleanupSock(sock);
      const err = lastDisconnect?.error;
      const status = err?.output?.statusCode ?? err?.statusCode ?? err?.data?.reason;
      const errMsg = err?.message || (status ? `Disconnected (${status})` : 'Connection closed');
      const DR = b.DisconnectReason || {};

      // Explicit device unlink / session invalidated on WhatsApp servers (401).
      if (status === DR.loggedOut || status === 401) {
        sessions.delete(id);
        store.removeAuth(id);
        lastStatus.set(id, {
          state: 'loggedout',
          error: 'WhatsApp unlinked or logged out (401). Please scan QR or link again.',
          registered: false, number: null, at: Date.now(),
        });
        console.log(`[${id}] logged out (401)`);
        D.logActivity({ sessionId: id, type: 'wa_disconnect', title: 'WhatsApp Unlinked (401)', detail: 'Session logged out from WhatsApp app' });
        return;
      }

      // Account forbidden / restricted (403): try once in case transient, then stop cleanly.
      if ((status === DR.forbidden || status === 403) && s.tries >= 1) {
        sessions.delete(id);
        lastStatus.set(id, {
          state: 'replaced',
          error: 'WhatsApp rejected the connection (403 Forbidden). Check your account status, then try reconnecting.',
          registered: s.registered, number: s.number, at: Date.now(),
        });
        console.warn(`[${id}] forbidden (403), stopped`);
        return;
      }

      // Connection replaced by another client (440): retry briefly for rolling restarts, then stop to avoid conflict loop.
      if (status === DR.connectionReplaced || status === 440) {
        if (s.replacedTries < 2) {
          s.replacedTries += 1;
          s.state = 'closed'; s.qr = s.code = null;
          s.error = 'Session conflict detected (440), checking takeover…';
          scheduleReconnect(10000 * s.replacedTries, s.tries + 1, s.registered ? null : s.phone);
          return;
        }
        sessions.delete(id);
        lastStatus.set(id, {
          state: 'replaced',
          error: 'Session replaced by another active connection (440). Ensure only one bot instance is running, then click Reconnect.',
          registered: s.registered, number: s.number, at: Date.now(),
        });
        console.warn(`[${id}] connection replaced (440), stopped`);
        return;
      }

      // 405 Method Not Allowed / stale WA Web client version: force refresh WA Web version on next try.
      if (status === 405) forceVerRefresh = true;

      const isRestart = status === DR.restartRequired || status === 515;

      // Unfinished login (QR/pairing never completed): clean up unregistered auth after ~10 attempts.
      if (!s.registered) {
        if (!isRestart && status !== 405 && s.tries >= 10) {
          sessions.delete(id);
          store.removeAuth(id);
          lastStatus.set(id, {
            state: 'expired',
            error: 'QR / pairing code expired before linking. Please try again.',
            registered: false, number: null, at: Date.now(),
          });
          return;
        }
        s.state = 'closed'; s.qr = s.code = null; s.error = isRestart ? null : errMsg;
        const nextTries = (isRestart || status === 405) ? s.tries : s.tries + 1;
        scheduleReconnect(isRestart ? 300 : 3000, nextTries, s.phone);
        return;
      }

      // Registered session: NEVER expire on transient network/protocol drops — always reconnect with bounded backoff.
      s.state = 'closed'; s.qr = s.code = null; s.error = isRestart ? null : errMsg;
      const delay = isRestart ? 300 : nextBackoff(s.tries);
      const nextTries = isRestart ? 0 : s.tries + 1;
      scheduleReconnect(delay, nextTries, null);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (seqs.get(id) !== seq || s.stale || type !== 'notify') return;
    if (s.cool.size > 1000) {
      const cutoff = Date.now() - 3600e3;
      for (const [k, ts] of s.cool) if (ts < cutoff) s.cool.delete(k);
    }
    for (const m of messages) {
      if (m?.key && m?.message) cacheMsg(s.msgCache, m.key, m.message);
      handleMessage(s, m, b).catch(e => console.error(`[${id}]`, e));
    }
  });

  sock.ev.on('group-participants.update', ev => {
    if (seqs.get(id) !== seq || s.stale) return;
    handleGroupUpdate(s, ev).catch(() => {});
  });

  return s;
}

async function logout(id, removeAllData = false) {
  seqs.set(id, (seqs.get(id) || 0) + 1);
  lastStatus.delete(id);
  const s = sessions.get(id);
  const prevNum = s?.number || '';
  if (s) {
    s.stale = true;
    clearTimeout(s.timer);
    clearInterval(s.watchdog);
    sessions.delete(id);
    try { await s.sock?.logout?.(); } catch {}
    cleanupSock(s.sock);
  }
  if (!removeAllData && s) {
    D.logActivity({ sessionId: id, type: 'wa_disconnect', title: 'WhatsApp Bot Disconnected', detail: prevNum ? `+${prevNum}` : 'Manual logout' });
  }
  await inFlight.get(id)?.catch(() => {});
  if (removeAllData) store.remove(id);
  else store.removeAuth(id);
}

function stopAll() {
  for (const [id, s] of sessions) {
    seqs.set(id, (seqs.get(id) || 0) + 1);
    s.stale = true;
    clearTimeout(s.timer);
    clearInterval(s.watchdog);
    cleanupSock(s.sock);
  }
  sessions.clear();
}

async function restoreAll() {
  const ids = new Set();
  for (const row of D.listAuthCreds()) {
    const c = parseJsonSafe(row.value);
    if (c?.registered && D.adminBySession(row.session_id)) ids.add(row.session_id);
  }
  const root = path.join(config.DATA_DIR, 'sessions');
  if (fs.existsSync(root)) {
    for (const id of fs.readdirSync(root)) {
      if (ids.has(id) || !D.adminBySession(id)) continue;
      const p = path.join(root, id, 'auth', 'creds.json');
      if (fs.existsSync(p)) {
        const c = parseJsonSafe(fs.readFileSync(p, 'utf8'));
        if (c?.registered) ids.add(id);
      }
    }
  }
  for (const id of ids) {
    start(id).catch(console.error);
    await new Promise(r => setTimeout(r, 350));
  }
}

function status(id) {
  const s = sessions.get(id);
  if (s) {
    return { state: s.state, qr: s.qr, code: s.code, number: s.number, error: s.error, registered: s.registered };
  }
  const st = lastStatus.get(id);
  if (st) {
    return { state: st.state, qr: null, code: null, number: st.number || null, error: st.error || null, registered: !!st.registered };
  }
  return { state: 'none', qr: null, code: null, number: null, error: null, registered: hasCreds(id) };
}

const get = id => sessions.get(id);
const count = () => sessions.size;
module.exports = { start, logout, stopAll, restoreAll, get, status, hasCreds, count, sessions };
