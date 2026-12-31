// One WhatsApp connection per user. Login = QR code or pairing code. Persistent SQLite session with zero auto-expiry.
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
const cancelSeqs = new Map();

let B;
let verCache = { version: null, at: 0 };
let forceVerRefresh = false;
let verEpoch = 0;
let verInFlight = null;
let restoreEpoch = 0;
let stopped = false;
let lastEnsure = 0;

// Both Pairing Code (creds.registered = true) and QR Login (creds.me.id + creds.account) count as paired!
const isPairedCreds = c => !!(c && (c.registered || (c.me?.id && c.account)));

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
    new Promise((_, rej) => {
      t = setTimeout(() => rej(new Error('timeout')), ms);
      if (typeof t.unref === 'function') t.unref();
    }),
  ]).finally(() => clearTimeout(t));
}

function invalidateWaVersion() {
  verEpoch++;
  verCache = { version: null, at: 0 };
  forceVerRefresh = true;
  verInFlight = null;
}

async function getWaVersion(b, force = false) {
  if (force || forceVerRefresh) {
    verEpoch++;
    verCache = { version: null, at: 0 };
    forceVerRefresh = false;
    verInFlight = null;
  }
  const now = Date.now();
  if (verCache.version && now - verCache.at < 6 * 3600e3) {
    return verCache.version;
  }
  if (verInFlight) return verInFlight;

  const epoch = verEpoch;
  const staleVersion = verCache.version;
  const job = (async () => {
    if (typeof b.fetchLatestWaWebVersion === 'function') {
      try {
        const res = await withTimeout(b.fetchLatestWaWebVersion({}), 3500);
        if (Array.isArray(res?.version) && res.version.length === 3 && res.isLatest !== false) {
          if (verEpoch === epoch) verCache = { version: res.version, at: Date.now() };
          return res.version;
        }
      } catch {}
    }
    if (typeof b.fetchLatestBaileysVersion === 'function') {
      try {
        const res = await withTimeout(b.fetchLatestBaileysVersion({}), 3500);
        if (Array.isArray(res?.version) && res.version.length === 3 && res.isLatest !== false) {
          if (verEpoch === epoch) verCache = { version: res.version, at: Date.now() };
          return res.version;
        }
      } catch {}
    }
    // If invalidated by 405 (staleVersion === null), return undefined so Baileys uses its default/latest cleanly.
    return staleVersion || undefined;
  })();

  verInFlight = job;
  try {
    return await job;
  } finally {
    if (verInFlight === job) verInFlight = null;
  }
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
      if (isPairedCreds(parsed)) {
        D.setAuth(id, 'creds', fileRaw);
        rawCreds = fileRaw;
      }
    }
  }
  let creds = rawCreds ? parseJsonSafe(rawCreds, b.BufferJSON.reviver) : null;
  if (creds && !isPairedCreds(creds) && (creds.me || creds.pairingCode)) {
    // Discard polluted unpaired creds (e.g. from an interrupted requestPairingCode flow) so validateConnection registers fresh.
    creds = null;
    D.clearAuth(id);
  }
  if (!creds) creds = b.initAuthCreds();
  if (isPairedCreds(creds) && !creds.registered) creds.registered = true;

  const saveCreds = () => {
    try {
      if (isPairedCreds(creds)) {
        creds.registered = true;
        D.setAuth(id, 'creds', JSON.stringify(creds, b.BufferJSON.replacer));
      } else {
        // Never persist temporary unpaired creds.me / pairingCode before pairing succeeds.
        const safeCreds = { ...creds, registered: false };
        delete safeCreds.me;
        delete safeCreds.pairingCode;
        D.setAuth(id, 'creds', JSON.stringify(safeCreds, b.BufferJSON.replacer));
      }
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
    if (isPairedCreds(c)) return true;
  }
  const legacyPath = path.join(store.dir(id), 'auth', 'creds.json');
  if (fs.existsSync(legacyPath)) {
    const c = parseJsonSafe(fs.readFileSync(legacyPath, 'utf8'));
    if (isPairedCreds(c)) return true;
  }
  return false;
}

// Await socket teardown briefly before dialing a new WebSocket so WhatsApp doesn't see two live clients (440).
async function cleanupSock(sock, waitClose = false) {
  if (!sock) return;
  try { sock.ev?.removeAllListeners?.('creds.update'); } catch {}
  try { sock.ev?.removeAllListeners?.('connection.update'); } catch {}
  try { sock.ev?.removeAllListeners?.('messages.upsert'); } catch {}
  try { sock.ev?.removeAllListeners?.('messages.update'); } catch {}
  try { sock.ev?.removeAllListeners?.('groups.update'); } catch {}
  try { sock.ev?.removeAllListeners?.('group-participants.update'); } catch {}
  try {
    sock.ws?.removeAllListeners?.('error');
    sock.ws?.on?.('error', () => {});
  } catch {}
  try {
    const p = Promise.resolve(sock.end?.(undefined));
    if (waitClose) {
      let t;
      await Promise.race([
        p.catch(() => {}),
        new Promise(r => {
          t = setTimeout(r, 1500);
          if (typeof t.unref === 'function') t.unref();
        }),
      ]).finally(() => clearTimeout(t));
    }
  } catch {}
}

function cacheMsg(map, key, message) {
  if (!key?.id || !message) return;
  const k = `${key.remoteJid || ''}:${key.id}:${key.fromMe ? '1' : '0'}`;
  map.set(k, message);
  if (map.size > 500) map.delete(map.keys().next().value);
}

// Progressive backoff (2s -> 4s -> 8s -> 16s -> 32s -> 60s max) with +-20% jitter so reconnects never hammer WhatsApp.
function nextBackoff(tries) {
  const base = Math.min(60000, Math.round(2000 * Math.pow(2, Math.min(tries, 6))));
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.max(1500, Math.round(base * jitter));
}

function isRestricted(s) {
  if (!s || !s.restrictedUntil) return false;
  if (s.restrictedUntil > Date.now()) return true;
  s.restrictedUntil = 0;
  s.restriction = null;
  return false;
}

function markRestricted(s, untilMs, type = 'reachout_timelock', detail = '') {
  if (!s) return;
  const nowMs = Date.now();
  const nextUntil = Math.max(nowMs + 60000, Number(untilMs) || (nowMs + 15 * 60000));
  const wasActive = isRestricted(s);
  s.restrictedUntil = Math.max(s.restrictedUntil || 0, nextUntil);
  s.restriction = { type, detail: detail || type, until: s.restrictedUntil, at: nowMs };
  if (!wasActive) {
    const mins = Math.max(1, Math.round((s.restrictedUntil - nowMs) / 60000));
    console.warn(`[${s.id}] WhatsApp restriction active (${type}, ~${mins}m): ${detail || type}`);
    try {
      D.logActivity({
        sessionId: s.id, type: 'wa_restrict',
        title: `WhatsApp Restriction Cooldown (~${mins}m)`,
        detail: detail || String(type),
        actor: s.number ? `+${s.number}` : 'system',
      });
    } catch {}
  }
}

const REPLACED_DELAYS_MS = [8000, 15000, 25000, 40000, 60000];

function start(id, phone = null, tries = 0, forceReconnect = false) {
  const baseCancel = cancelSeqs.get(id) || 0;
  const prev = inFlight.get(id) || Promise.resolve();
  const job = prev.catch(() => {}).then(() => _start(id, phone, tries, forceReconnect, baseCancel));
  inFlight.set(id, job);
  job.finally(() => { if (inFlight.get(id) === job) inFlight.delete(id); });
  return job;
}

async function _start(id, phone = null, tries = 0, forceReconnect = false, baseCancel = (cancelSeqs.get(id) || 0)) {
  if ((cancelSeqs.get(id) || 0) !== baseCancel) return null;
  const old = sessions.get(id);
  if (old && !forceReconnect && ['connected', 'qr', 'pairing', 'connecting'].includes(old.state)) {
    return old;
  }
  if (old) {
    old.stale = true;
    clearTimeout(old.timer);
    clearInterval(old.watchdog);
    await cleanupSock(old.sock, true);
    if ((cancelSeqs.get(id) || 0) !== baseCancel) {
      if (sessions.get(id) === old) sessions.delete(id);
      return null;
    }
  }
  const seq = (seqs.get(id) || 0) + 1;
  seqs.set(id, seq);
  lastStatus.delete(id);

  const logger = pino({ level: 'silent' });
  const nowTs = Date.now();
  const s = {
    id, sock: null, logger, state: 'connecting', qr: null, code: null,
    phone: phone || null, number: old?.number || null, registered: old?.registered || false,
    sent: old?.sent || new Set(), cool: old?.cool || new Map(), msgCache: old?.msgCache || new Map(),
    seen: old?.seen || new Map(), cmdCool: old?.cmdCool || new Map(), locks: old?.locks || new Set(),
    groupMetaCache: old?.groupMetaCache || new Map(), inviteCache: old?.inviteCache || new Map(),
    restrictedUntil: old?.restrictedUntil || 0, restriction: old?.restriction || null,
    replacedAlerted: old?.replacedAlerted || false,
    sendQueue: Promise.resolve(), lastSendAt: old?.lastSendAt || 0,
    error: null, tries,
    replacedTries: (forceReconnect && old) ? (old.replacedTries || 0) : 0,
    forbiddenTries: (forceReconnect && old) ? (old.forbiddenTries || 0) : 0,
    ver405Tries: (forceReconnect && old) ? (old.ver405Tries || 0) : 0,
    pairingPending: false, stale: false, stateAt: nowTs, connectingAt: nowTs, timer: null, watchdog: null,
  };
  sessions.set(id, s);

  const aborted = () => (cancelSeqs.get(id) || 0) !== baseCancel || seqs.get(id) !== seq || s.stale;
  const abortCleanup = () => {
    if (sessions.get(id) === s) sessions.delete(id);
    return null;
  };

  const scheduleReconnect = (delayMs, nextTries, nextPhone = null) => {
    if (aborted()) return;
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      if (sessions.get(id) === s && seqs.get(id) === seq && !s.stale) {
        start(id, nextPhone, nextTries, true).catch(console.error);
      }
    }, delayMs);
    if (typeof s.timer.unref === 'function') s.timer.unref();
  };

  let b, state, saveCreds, version, sock;
  try {
    b = await baileys();
    if (aborted()) return abortCleanup();

    const authDir = path.join(store.dir(id), 'auth');
    ({ state, saveCreds } = await useSqliteAuthState(id, b, authDir));
    if (aborted()) return abortCleanup();

    s.registered = isPairedCreds(state.creds);
    if (s.registered) s.phone = null;

    version = await getWaVersion(b);
    if (aborted()) return abortCleanup();

    sock = b.makeWASocket({
      ...(version ? { version } : {}),
      logger,
      printQRInTerminal: false,
      markOnlineOnConnect: false,
      emitOwnEvents: false,
      browser: b.Browsers?.macOS ? b.Browsers.macOS('Chrome') : ['Mac OS', 'Chrome', '14.4.1'],
      auth: { creds: state.creds, keys: b.makeCacheableSignalKeyStore(state.keys, logger) },
      keepAliveIntervalMs: 30000,
      connectTimeoutMs: 45000,
      defaultQueryTimeoutMs: 60000,
      retryRequestDelayMs: 2000,
      maxMsgRetryCount: 3,
      syncFullHistory: false,
      shouldSyncHistoryMessage: ({ syncType }) => syncType !== b.proto?.HistorySync?.HistorySyncType?.FULL,
      generateHighQualityLinkPreview: false,
      getMessage: async key => s.msgCache.get(`${key.remoteJid || ''}:${key.id}:${key.fromMe ? '1' : '0'}`),
      cachedGroupMetadata: async jid => {
        const c = s.groupMetaCache.get(jid);
        return (c && Date.now() - c.t < 300000) ? c.m : undefined;
      },
    });
    if (aborted()) {
      await cleanupSock(sock, true);
      return abortCleanup();
    }
    s.sock = sock;
  } catch (err) {
    if (aborted()) return abortCleanup();
    s.state = 'closed';
    s.stateAt = Date.now();
    s.error = err?.message || 'Connection startup error, retrying…';
    if (!s.registered && s.tries >= 10) {
      sessions.delete(id);
      store.removeAuth(id);
      lastStatus.set(id, { state: 'expired', error: s.error, registered: false, number: null, at: Date.now() });
      return null;
    }
    const delay = s.registered ? nextBackoff(s.tries) : 3000;
    scheduleReconnect(delay, s.tries + 1, s.registered ? null : s.phone);
    return s;
  }

  if (typeof sock.ws?.on === 'function') {
    sock.ws.on('error', err => console.error(`[${id}] ws error:`, err?.message || err));
  }

  // Remember IDs and bodies of messages sent by the bot BEFORE sending (prevents echo races) and serialize outgoing sends with human pacing.
  const send = sock.sendMessage.bind(sock);
  sock.sendMessage = (jid, content, options = {}) => {
    const run = async () => {
      if (s.stale || seqs.get(id) !== seq) throw new Error('Session closed');
      const isLightweight = !!(content && (content.react || content.delete));
      const minGap = isLightweight
        ? (250 + Math.floor(Math.random() * 250))
        : (450 + Math.floor(Math.random() * 400));
      const waitMs = Math.max(0, (s.lastSendAt || 0) + minGap - Date.now());
      if (waitMs > 0) {
        await new Promise(r => {
          const t = setTimeout(r, waitMs);
          if (typeof t.unref === 'function') t.unref();
        });
      }
      if (s.stale || seqs.get(id) !== seq) throw new Error('Session closed');

      const opts = (options && typeof options === 'object') ? { ...options } : {};
      if (!opts.messageId && typeof b.generateMessageIDV2 === 'function') {
        try {
          opts.messageId = b.generateMessageIDV2(sock.user?.id || state.creds?.me?.id);
        } catch {}
      }
      if (opts.messageId) {
        s.sent.add(opts.messageId);
        if (s.sent.size > 500) s.sent.delete(s.sent.values().next().value);
      }

      s.lastSendAt = Date.now();
      try {
        // A send that never settles must not block every later message in the queue.
        const isMedia = !!(content && (content.image || content.video || content.audio || content.document || content.sticker));
        let timer;
        const r = await Promise.race([
          send(jid, content, opts),
          new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('Send timed out')), isMedia ? 120000 : 45000); }),
        ]).finally(() => clearTimeout(timer));
        if (r?.key?.id) {
          s.sent.add(r.key.id);
          if (s.sent.size > 500) s.sent.delete(s.sent.values().next().value);
          cacheMsg(s.msgCache, r.key, r.message);
        }
        return r;
      } catch (err) {
        const code = err?.output?.statusCode ?? err?.statusCode ?? err?.data?.reason ?? '';
        const msg = String(err?.message || '');
        if (String(code) === '463' || /restricted|timelock/i.test(msg)) {
          markRestricted(s, Date.now() + 15 * 60000, 'ack_463', 'WhatsApp returned 463 account restriction');
        }
        throw err;
      }
    };
    const job = (s.sendQueue || Promise.resolve()).catch(() => {}).then(run);
    s.sendQueue = job.catch(() => {});
    return job;
  };

  // Watchdog: catches stalled handshakes (allowing slow CB:success 812-prekey uploads >= 95s) or silently dead WebSockets.
  s.watchdog = setInterval(() => {
    if (seqs.get(id) !== seq || sessions.get(id) !== s || s.stale) {
      clearInterval(s.watchdog);
      return;
    }
    const nowMs = Date.now();
    const age = nowMs - s.stateAt;
    const totalConnectingAge = nowMs - s.connectingAt;
    const wsExplicitlyClosed = sock.ws && (
      ('isClosed' in sock.ws && sock.ws.isClosed) ||
      ('isConnecting' in sock.ws && !sock.ws.isOpen && !sock.ws.isConnecting) ||
      (typeof sock.ws.readyState === 'number' && sock.ws.readyState > 1)
    );
    const wsConnClosed = sock.ws && (
      ('isOpen' in sock.ws && !sock.ws.isOpen) ||
      (typeof sock.ws.readyState === 'number' && sock.ws.readyState > 1)
    );
    if (s.state === 'connecting' && (age > 105000 || totalConnectingAge > 180000 || (wsExplicitlyClosed && age > 30000))) {
      console.warn(`[${id}] handshake timed out, restarting socket`);
      clearInterval(s.watchdog);
      s.state = 'closed'; s.stateAt = Date.now(); s.error = 'Waiting for network, retrying…';
      cleanupSock(sock, true).finally(() => scheduleReconnect(s.registered ? 2000 : 3000, s.tries + 1, s.registered ? null : s.phone));
    } else if (s.state === 'connected' && wsConnClosed && age > 10000) {
      console.warn(`[${id}] silent socket close detected, reconnecting`);
      clearInterval(s.watchdog);
      s.state = 'closed'; s.stateAt = Date.now(); s.qr = s.code = null; s.error = 'Connection lost, reconnecting…';
      cleanupSock(sock, true).finally(() => scheduleReconnect(1000, 0, null));
    }
  }, 15000);
  if (typeof s.watchdog.unref === 'function') s.watchdog.unref();

  sock.ev.on('creds.update', update => {
    if (seqs.get(id) !== seq || s.stale) return;
    s.stateAt = Date.now();
    if (update && typeof update === 'object') Object.assign(state.creds, update);
    if (isPairedCreds(state.creds)) state.creds.registered = true;
    s.registered = isPairedCreds(state.creds);
    Promise.resolve(saveCreds()).catch(e => console.error(`[${id}] saveCreds error:`, e.message));
  });

  sock.ev.on('connection.update', async u => {
    if (seqs.get(id) !== seq || s.stale) return;
    const { connection, lastDisconnect, qr, isNewLogin, reachoutTimeLock } = u;
    s.stateAt = Date.now();
    if (reachoutTimeLock) {
      if (reachoutTimeLock.isActive) {
        const endTs = reachoutTimeLock.timeEnforcementEnds ? new Date(reachoutTimeLock.timeEnforcementEnds).getTime() : 0;
        const until = Number.isFinite(endTs) && endTs > Date.now() ? endTs : (Date.now() + 30 * 60000);
        markRestricted(
          s, until,
          reachoutTimeLock.enforcementType || 'reachout_timelock',
          `Restriction active until ${new Date(until).toISOString().replace('T', ' ').slice(0, 16)} UTC`
        );
      } else {
        s.restrictedUntil = 0;
        s.restriction = null;
      }
    }
    if (isNewLogin || isPairedCreds(state.creds)) {
      state.creds.registered = true;
      s.registered = true;
      if (isNewLogin && s.state !== 'connected') {
        if (s.state !== 'connecting') s.connectingAt = Date.now();
        s.state = 'connecting';
        s.qr = s.code = null;
      }
      saveCreds();
    } else {
      s.registered = isPairedCreds(state.creds);
    }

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
            if (seqs.get(id) === seq && !s.stale) {
              s.stale = true;
              seqs.set(id, (seqs.get(id) || 0) + 1);
              s.state = 'none';
              s.qr = null;
              s.code = null;
              s.phone = null;
              s.error = e?.message || 'Failed to generate pairing code';
              clearTimeout(s.timer);
              clearInterval(s.watchdog);
              if (sessions.get(id) === s) sessions.delete(id);
              lastStatus.set(id, {
                state: 'none',
                error: s.error,
                registered: false,
                number: null,
                at: Date.now(),
              });
              store.removeAuth(id);
              await cleanupSock(sock, true);
            }
          } finally {
            s.pairingPending = false;
          }
        }
      } else if (!s.registered) {
        try {
          const dataUrl = await QRCode.toDataURL(qr, { margin: 1, width: 300 });
          if (seqs.get(id) === seq && !s.stale && !s.registered && s.state !== 'connected' && s.state !== 'closed') {
            s.qr = dataUrl; s.state = 'qr'; s.error = null;
          }
        } catch (e) { s.error = e.message; }
      }
    }

    if (connection === 'open') {
      s.state = 'connected'; s.qr = s.code = s.error = null; s.phone = null;
      s.tries = 0; s.replacedTries = 0; s.forbiddenTries = 0; s.ver405Tries = 0;
      s.replacedAlerted = false;
      state.creds.registered = true;
      s.registered = true;
      saveCreds();
      s.number = (sock.user?.id || state.creds?.me?.id || '').split(':')[0].split('@')[0];
      try {
        const adm = D.adminBySession(id);
        if (adm && s.number && adm.phone !== s.number) {
          D.db.prepare('UPDATE admins SET phone=? WHERE id=?').run(s.number, adm.id);
        }
      } catch {}
      console.log(`[${id}] connected: ${s.number}`);
      D.logActivity({ sessionId: id, type: 'wa_connect', title: 'WhatsApp Bot Connected', detail: `+${s.number}`, actor: `+${s.number}` });
    }

    if (connection === 'close') {
      clearInterval(s.watchdog);
      const err = lastDisconnect?.error;
      const status = err?.output?.statusCode ?? err?.statusCode ?? err?.data?.reason;
      const errMsg = err?.message || (status ? `Disconnected (${status})` : 'Connection closed');
      const DR = b.DisconnectReason || {};

      // Explicit device unlink from WhatsApp mobile app / server session revocation (401).
      if (status === DR.loggedOut || status === 401) {
        sessions.delete(id);
        store.removeAuth(id);
        lastStatus.set(id, {
          state: 'loggedout',
          error: 'WhatsApp unlinked from mobile app or logged out (401). Link again with QR or Pairing Code.',
          registered: false, number: null, at: Date.now(),
        });
        console.log(`[${id}] logged out (401)`);
        D.logActivity({ sessionId: id, type: 'wa_disconnect', title: 'WhatsApp Unlinked (401)', detail: 'Session logged out from WhatsApp app' });
        await cleanupSock(sock, true);
        return;
      }

      // Account forbidden / restricted (403): preserve auth! Pause cleanly into 'restricted' without hammering WhatsApp.
      if (status === DR.forbidden || status === 403) {
        markRestricted(s, Date.now() + 30 * 60000, 'forbidden_403', 'WhatsApp rejected the connection (403 Forbidden)');
        sessions.delete(id);
        lastStatus.set(id, {
          state: 'restricted',
          error: 'WhatsApp temporarily restricted or rejected this device (403). Wait until the restriction lifts in WhatsApp, then click Reconnect.',
          registered: s.registered, number: s.number, at: Date.now(),
        });
        console.warn(`[${id}] forbidden/restricted (403), paused`);
        D.logActivity({ sessionId: id, type: 'wa_disconnect', title: 'WhatsApp Restricted / Paused (403)', detail: 'Preserved auth; paused auto-reconnect to protect account' });
        await cleanupSock(sock, true);
        return;
      }

      // Deployments can briefly overlap old and new processes. Keep auth and retry slowly until the old socket is gone.
      if (status === DR.connectionReplaced || status === 440) {
        if (s.replacedTries < REPLACED_DELAYS_MS.length) {
          const delayMs = REPLACED_DELAYS_MS[s.replacedTries];
          s.replacedTries += 1;
          s.state = 'closed'; s.qr = s.code = null;
          s.error = `Session takeover check (${s.replacedTries}/${REPLACED_DELAYS_MS.length}), reconnecting…`;
          await cleanupSock(sock, true);
          scheduleReconnect(delayMs, s.tries + 1, s.registered ? null : s.phone);
          return;
        }
        s.state = 'closed'; s.qr = s.code = null;
        s.error = 'Another deployment instance is still closing; retrying automatically in 60 seconds…';
        console.warn(`[${id}] connection replaced (440), retrying in 60s`);
        if (!s.replacedAlerted) {
          D.logActivity({ sessionId: id, type: 'wa_disconnect', title: 'WhatsApp reconnecting after deployment overlap', detail: 'Session replaced by another active connection; automatic retry continues every 60 seconds' });
          s.replacedAlerted = true;
        }
        await cleanupSock(sock, true);
        scheduleReconnect(60000, s.tries + 1, s.registered ? null : s.phone);
        return;
      }

      // 405 Method Not Allowed / stale WA Web client version: invalidate cache & force refresh on next try.
      if (status === 405) invalidateWaVersion();

      const isRestart = status === DR.restartRequired || status === 515;

      // Unfinished login (QR/pairing never completed): clean up unregistered auth after ~10 attempts.
      if (!s.registered) {
        const free405 = status === 405 && s.ver405Tries < 2;
        if (free405) s.ver405Tries += 1;
        if (!isRestart && !free405 && s.tries >= 10) {
          sessions.delete(id);
          store.removeAuth(id);
          lastStatus.set(id, {
            state: 'expired',
            error: 'QR / pairing code expired before linking. Please try again.',
            registered: false, number: null, at: Date.now(),
          });
          await cleanupSock(sock, true);
          return;
        }
        s.state = 'closed'; s.qr = s.code = null; s.error = isRestart ? null : errMsg;
        const nextTries = (isRestart || free405) ? s.tries : s.tries + 1;
        await cleanupSock(sock, true);
        scheduleReconnect(isRestart ? 300 : 3000, nextTries, s.phone);
        return;
      }

      // Paired session: NEVER expire and NEVER delete credentials on network/data loss — always auto-reconnect!
      s.state = 'closed'; s.qr = s.code = null; s.error = isRestart ? null : errMsg;
      const delay = isRestart ? 300 : nextBackoff(s.tries);
      const nextTries = isRestart ? 0 : s.tries + 1;
      await cleanupSock(sock, true);
      scheduleReconnect(delay, nextTries, null);
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (seqs.get(id) !== seq || s.stale) return;
    // Chat saving also needs 'append' (the bot's own replies and messages received while offline).
    for (const m of messages) {
      try { require('./chatlog').record(s, m); } catch (e) { console.error(`[${id}] chatlog:`, e?.message || e); }
    }
    s.posts ||= new Map();
    for (const m of messages) {
      const jid = m?.key?.remoteJid || '';
      if (!m.message || !jid || jid === 'status@broadcast') continue;
      s.posts.set(`${jid}:${m.key.id}`, m);
      if (m.key.server_id) s.posts.set(`${jid}:${m.key.server_id}`, m);
      while (s.posts.size > 600) s.posts.delete(s.posts.keys().next().value);
    }
    // Baileys can deliver your own Channel posts as 'append', so fresh Channel commands must be let through too.
    const isFreshChannelCmd = m => {
      if (!m?.key?.remoteJid?.endsWith('@newsletter')) return false;
      const text = String(m.message?.extendedTextMessage?.text || m.message?.conversation || '').trim();
      const ts = Number(m.messageTimestamp?.low ?? m.messageTimestamp ?? 0);
      const fresh = !ts || Date.now() / 1000 - ts < 90;
      const isCmd = text.startsWith(require('./store').load(id).prefix);
      if (isCmd) console.log(`[${id}] channel command "${text.slice(0, 30)}" type=${type} fresh=${fresh}`);
      return isCmd && fresh;
    };
    if (type !== 'notify') messages = messages.filter(isFreshChannelCmd);
    else messages.forEach(isFreshChannelCmd); // log only
    if (!messages.length) return;
    while (s.cool.size > 1000) s.cool.delete(s.cool.keys().next().value);
    for (const m of messages) {
      if (m?.key && m?.message) cacheMsg(s.msgCache, m.key, m.message);
      handleMessage(s, m, b).catch(e => console.error(`[${id}]`, e));
    }
  });

  sock.ev.on('messages.update', updates => {
    if (seqs.get(id) !== seq || s.stale || !Array.isArray(updates)) return;
    for (const u of updates) {
      const params = u?.update?.messageStubParameters;
      if (Array.isArray(params) && params.some(p => String(p) === '463' || /restricted/i.test(String(p)))) {
        markRestricted(s, Date.now() + 15 * 60000, 'ack_463', 'WhatsApp returned 463 restriction ack');
        if (typeof sock.fetchAccountReachoutTimelock === 'function') {
          sock.fetchAccountReachoutTimelock().catch(() => {});
        }
        break;
      }
    }
  });

  sock.ev.on('groups.update', updates => {
    if (seqs.get(id) !== seq || s.stale || !Array.isArray(updates)) return;
    for (const g of updates) {
      if (g?.id) s.groupMetaCache.delete(g.id);
    }
  });

  sock.ev.on('group-participants.update', ev => {
    if (seqs.get(id) !== seq || s.stale) return;
    if (ev?.id) s.groupMetaCache.delete(ev.id);
    handleGroupUpdate(s, ev).catch(() => {});
  });

  return s;
}

function pause(id) {
  cancelSeqs.set(id, (cancelSeqs.get(id) || 0) + 1);
  seqs.set(id, (seqs.get(id) || 0) + 1);
  lastStatus.delete(id);
  const s = sessions.get(id);
  if (s) {
    s.stale = true;
    clearTimeout(s.timer);
    clearInterval(s.watchdog);
    sessions.delete(id);
  }
  const prev = inFlight.get(id) || Promise.resolve();
  const job = prev.catch(() => {}).then(async () => {
    const leftover = sessions.get(id);
    if (leftover) {
      leftover.stale = true;
      clearTimeout(leftover.timer);
      clearInterval(leftover.watchdog);
      sessions.delete(id);
      await cleanupSock(leftover.sock, true);
    }
    if (s?.sock) await cleanupSock(s.sock, true);
  });
  inFlight.set(id, job);
  job.finally(() => { if (inFlight.get(id) === job) inFlight.delete(id); });
  return job;
}

function logout(id, removeAllData = false) {
  cancelSeqs.set(id, (cancelSeqs.get(id) || 0) + 1);
  seqs.set(id, (seqs.get(id) || 0) + 1);
  lastStatus.delete(id);
  const s = sessions.get(id);
  const prevNum = s?.number || '';
  const wasConnectedOrPaired = !!(s && (s.registered || s.state === 'connected'));
  if (s) {
    s.stale = true;
    clearTimeout(s.timer);
    clearInterval(s.watchdog);
    sessions.delete(id);
  }
  const prev = inFlight.get(id) || Promise.resolve();
  const job = prev.catch(() => {}).then(async () => {
    const leftover = sessions.get(id);
    if (leftover) {
      leftover.stale = true;
      clearTimeout(leftover.timer);
      clearInterval(leftover.watchdog);
      sessions.delete(id);
      await cleanupSock(leftover.sock, true);
    }
    if (s?.sock) {
      let t;
      try {
        await Promise.race([
          Promise.resolve(s.sock.logout?.()),
          new Promise(r => {
            t = setTimeout(r, 2000);
            if (typeof t.unref === 'function') t.unref();
          }),
        ]);
      } catch {} finally {
        clearTimeout(t);
      }
      await cleanupSock(s.sock, true);
    }
    if (!removeAllData && wasConnectedOrPaired) {
      D.logActivity({ sessionId: id, type: 'wa_disconnect', title: 'WhatsApp Bot Disconnected', detail: prevNum ? `+${prevNum}` : 'Manual logout' });
    }
    if (removeAllData) store.remove(id);
    else store.removeAuth(id);
  });
  inFlight.set(id, job);
  job.finally(() => { if (inFlight.get(id) === job) inFlight.delete(id); });
  return job;
}

function stopAll() {
  stopped = true;
  restoreEpoch++;
  const jobs = [];
  for (const [id, s] of sessions) {
    cancelSeqs.set(id, (cancelSeqs.get(id) || 0) + 1);
    seqs.set(id, (seqs.get(id) || 0) + 1);
    s.stale = true;
    clearTimeout(s.timer);
    clearInterval(s.watchdog);
    jobs.push(cleanupSock(s.sock, true));
  }
  sessions.clear();
  for (const [id, job] of inFlight) {
    cancelSeqs.set(id, (cancelSeqs.get(id) || 0) + 1);
    seqs.set(id, (seqs.get(id) || 0) + 1);
    jobs.push(job.catch(() => {}));
  }
  return Promise.allSettled(jobs);
}

async function restoreAll() {
  stopped = false;
  const epoch = ++restoreEpoch;
  const ids = new Set();
  for (const row of D.listAuthCreds()) {
    const c = parseJsonSafe(row.value);
    const admin = D.adminBySession(row.session_id);
    if (isPairedCreds(c) && admin?.active) ids.add(row.session_id);
  }
  const root = path.join(config.DATA_DIR, 'sessions');
  if (fs.existsSync(root)) {
    for (const id of fs.readdirSync(root)) {
      if (ids.has(id)) continue;
      const admin = D.adminBySession(id);
      if (!admin?.active) continue;
      const p = path.join(root, id, 'auth', 'creds.json');
      try {
        if (fs.existsSync(p)) {
          const c = parseJsonSafe(fs.readFileSync(p, 'utf8'));
          if (isPairedCreds(c)) ids.add(id);
        }
      } catch {}
    }
  }
  let slots = sessions.size;
  for (const id of ids) {
    if (restoreEpoch !== epoch) return;
    if (!sessions.has(id) && slots >= config.MAX_SESSIONS) {
      console.warn(`restoreAll: reached MAX_SESSIONS (${config.MAX_SESSIONS}), skipping remaining sessions`);
      break;
    }
    if (!sessions.has(id)) slots++;
    start(id).catch(console.error);
    await new Promise(r => setTimeout(r, 350));
    if (restoreEpoch !== epoch) return;
  }
}

// Paired + non-suspended accounts (including Free security-only accounts) whose WhatsApp stays online.
function collectRestorable() {
  const ids = new Set();
  for (const row of D.listAuthCreds()) {
    const c = parseJsonSafe(row.value);
    const admin = D.adminBySession(row.session_id);
    if (isPairedCreds(c) && admin?.active) ids.add(row.session_id);
  }
  return ids;
}

// Self-healing supervisor: revives any paired session that is missing, stuck closed, or paused (440/403) for a while.
// Called by an internal timer AND by every health/API hit, so any wake-up of the host process re-links WhatsApp at once.
function ensureAlive(force = false) {
  if (stopped) return 0;
  const t = Date.now();
  if (!force && t - lastEnsure < 15000) return 0;
  lastEnsure = t;
  let started = 0;
  let ids;
  try { ids = collectRestorable(); } catch { return 0; }
  for (const id of ids) {
    if (inFlight.has(id)) continue;
    const s = sessions.get(id);
    if (!s) {
      const st = lastStatus.get(id);
      if (st && (st.state === 'loggedout' || st.state === 'expired' || st.state === 'restricted')) continue;
      if (st && st.state === 'replaced' && t - (st.at || 0) < 5 * 60000) continue;
      if (sessions.size >= config.MAX_SESSIONS) break;
      start(id).catch(() => {});
      started++;
    } else if (s.state === 'closed' && t - s.stateAt > 120000) {
      start(id, null, 0, true).catch(() => {});
      started++;
    }
  }
  return started;
}

function status(id) {
  const s = sessions.get(id);
  if (s) {
    const rest = isRestricted(s);
    return {
      state: s.state, qr: s.qr, code: s.code, number: s.number, error: s.error, registered: s.registered,
      restrictedUntil: rest ? s.restrictedUntil : 0,
      restriction: rest ? s.restriction : null,
    };
  }
  const st = lastStatus.get(id);
  if (st) {
    return {
      state: st.state, qr: null, code: null, number: st.number || null, error: st.error || null, registered: !!st.registered,
      restrictedUntil: st.state === 'restricted' ? (st.at || Date.now()) : 0,
      restriction: null,
    };
  }
  return { state: 'none', qr: null, code: null, number: null, error: null, registered: hasCreds(id), restrictedUntil: 0, restriction: null };
}

const get = id => sessions.get(id);
const count = () => sessions.size;
module.exports = { start, pause, logout, stopAll, restoreAll, ensureAlive, get, status, hasCreds, count, sessions, isRestricted, markRestricted };
