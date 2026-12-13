// SQLite database: users/admins, plans, site settings, activity history, request metrics, store & WhatsApp auth.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const config = require('../config');

function openDb(dbPath) {
  try {
    const Database = require('better-sqlite3');
    const conn = new Database(dbPath);
    conn.pragma('busy_timeout = 5000');
    conn.pragma('journal_mode = WAL');
    conn.pragma('synchronous = NORMAL');
    conn._driver = 'better-sqlite3';
    return conn;
  } catch (err) {
    let DatabaseSync;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch {
      throw new Error(`SQLite unavailable: better-sqlite3 failed (${err.message}) and built-in node:sqlite requires Node >= 22.13 (current: ${process.version}).`);
    }
    const raw = new DatabaseSync(dbPath);
    let txDepth = 0;
    const runTx = (mode, fn) => (...args) => {
      const sp = txDepth > 0 ? `sp_${txDepth}` : null;
      raw.exec(sp ? `SAVEPOINT ${sp}` : `BEGIN ${mode}`);
      txDepth++;
      try {
        const res = fn(...args);
        raw.exec(sp ? `RELEASE ${sp}` : 'COMMIT');
        return res;
      } catch (e) {
        try {
          if (sp) {
            raw.exec(`ROLLBACK TO ${sp}`);
            raw.exec(`RELEASE ${sp}`);
          } else {
            raw.exec('ROLLBACK');
          }
        } catch {}
        throw e;
      } finally {
        txDepth--;
      }
    };
    const compat = {
      pragma: sql => raw.exec('PRAGMA ' + sql),
      exec: sql => raw.exec(sql),
      prepare: sql => {
        const st = raw.prepare(sql);
        return { get: (...a) => st.get(...a), all: (...a) => st.all(...a), run: (...a) => st.run(...a), iterate: (...a) => st.iterate(...a) };
      },
      transaction: fn => {
        const exec = runTx('DEFERRED', fn);
        exec.immediate = runTx('IMMEDIATE', fn);
        return exec;
      },
      close: () => raw.close(),
    };
    compat.pragma('busy_timeout = 5000');
    compat.pragma('journal_mode = WAL');
    compat.pragma('synchronous = NORMAL');
    compat._driver = 'node:sqlite';
    console.log('SQLite: using built-in node:sqlite');
    return compat;
  }
}

fs.mkdirSync(config.DATA_DIR, { recursive: true });
const db = openDb(path.join(config.DATA_DIR, 'ikickpro.db'));
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS admins(
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, pass TEXT NOT NULL, name TEXT DEFAULT '',
  phone TEXT DEFAULT '', role TEXT DEFAULT 'admin', parent_id INTEGER DEFAULT 0, session_id TEXT UNIQUE, expires_at INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1, gateway TEXT DEFAULT '{}', created INTEGER, last_seen INTEGER DEFAULT 0,
  req_count INTEGER DEFAULT 0, wa_msgs INTEGER DEFAULT 0, wa_cmds INTEGER DEFAULT 0, guard_hits INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS site_settings(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS plans(id INTEGER PRIMARY KEY, name TEXT, days INTEGER DEFAULT 0, hours INTEGER DEFAULT 0, price REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sub_log(id INTEGER PRIMARY KEY, admin_id INTEGER, days INTEGER DEFAULT 0, hours INTEGER DEFAULT 0, note TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS activity_log(
  id INTEGER PRIMARY KEY, admin_id INTEGER, session_id TEXT DEFAULT '', type TEXT NOT NULL,
  title TEXT NOT NULL, detail TEXT DEFAULT '', actor TEXT DEFAULT '', created INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS req_stats(
  bucket TEXT PRIMARY KEY, http_reqs INTEGER DEFAULT 0, api_reqs INTEGER DEFAULT 0,
  wa_msgs INTEGER DEFAULT 0, wa_cmds INTEGER DEFAULT 0, wa_guard INTEGER DEFAULT 0, signups INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, admin_id INTEGER NOT NULL, name TEXT NOT NULL, description TEXT DEFAULT '',
  price REAL NOT NULL, days INTEGER DEFAULT 0, hours INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS stock(
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, username TEXT, password TEXT,
  status TEXT DEFAULT 'available', order_id TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS orders(
  id TEXT PRIMARY KEY, admin_id INTEGER NOT NULL, product_id INTEGER NOT NULL, chat_jid TEXT NOT NULL,
  amount INTEGER NOT NULL, provider TEXT, status TEXT DEFAULT 'pending', txn TEXT, gw_ref TEXT, note TEXT,
  stock_id INTEGER, sent INTEGER DEFAULT 0, created INTEGER, paid_at INTEGER, delivered_at INTEGER, expires_at INTEGER, pay_url TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS wa_auth(
  session_id TEXT NOT NULL, key_id TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY(session_id, key_id));
CREATE INDEX IF NOT EXISTS idx_orders_admin ON orders(admin_id, created);
CREATE INDEX IF NOT EXISTS idx_stock_prod ON stock(product_id, status);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created DESC);
CREATE INDEX IF NOT EXISTS idx_activity_admin ON activity_log(admin_id, created DESC);
`);

// Smoothly migrate existing databases that lack newer user/metrics columns.
const adminCols = new Set(db.prepare('PRAGMA table_info(admins)').all().map(r => r.name));
for (const [col, def] of [
  ['phone', "TEXT DEFAULT ''"],
  ['parent_id', 'INTEGER DEFAULT 0'],
  ['last_seen', 'INTEGER DEFAULT 0'],
  ['req_count', 'INTEGER DEFAULT 0'],
  ['wa_msgs', 'INTEGER DEFAULT 0'],
  ['wa_cmds', 'INTEGER DEFAULT 0'],
  ['guard_hits', 'INTEGER DEFAULT 0'],
]) {
  if (!adminCols.has(col)) db.exec(`ALTER TABLE admins ADD COLUMN ${col} ${def}`);
}
const orderCols = new Set(db.prepare('PRAGMA table_info(orders)').all().map(r => r.name));
if (!orderCols.has('pay_url')) db.exec("ALTER TABLE orders ADD COLUMN pay_url TEXT DEFAULT ''");
const prodCols = new Set(db.prepare('PRAGMA table_info(products)').all().map(r => r.name));
if (!prodCols.has('hours')) db.exec('ALTER TABLE products ADD COLUMN hours INTEGER DEFAULT 0');
const planCols = new Set(db.prepare('PRAGMA table_info(plans)').all().map(r => r.name));
if (!planCols.has('hours')) db.exec('ALTER TABLE plans ADD COLUMN hours INTEGER DEFAULT 0');
const subCols = new Set(db.prepare('PRAGMA table_info(sub_log)').all().map(r => r.name));
if (!subCols.has('hours')) db.exec('ALTER TABLE sub_log ADD COLUMN hours INTEGER DEFAULT 0');

const now = () => Date.now();
const HOUR = 3600000;
const DAY = 86400000;
const rid = n => crypto.randomBytes(n).toString('hex');
const ttlMs = (days = 0, hours = 0) =>
  (Math.max(0, Math.floor(+days) || 0) * DAY) + (Math.max(0, Math.floor(+hours) || 0) * HOUR);
function fmtDuration(days = 0, hours = 0) {
  const d = Math.max(0, Math.floor(+days) || 0);
  const h = Math.max(0, Math.floor(+hours) || 0);
  const parts = [];
  if (d) parts.push(`${d} day${d === 1 ? '' : 's'}`);
  if (h) parts.push(`${h} hour${h === 1 ? '' : 's'}`);
  return parts.join(' ');
}

function hashPw(pw) { const s = rid(16); return s + ':' + crypto.scryptSync(pw, s, 32).toString('hex'); }
function checkPw(pw, st) {
  const [s, h] = (st || '').split(':'); if (!s || !h) return false;
  const a = crypto.scryptSync(String(pw), s, 32), b = Buffer.from(h, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

if (!db.prepare('SELECT 1 FROM plans').get()) {
  const ins = db.prepare('INSERT INTO plans(name,days,price) VALUES(?,?,0)');
  [['1 Month', 30], ['3 Months', 90], ['6 Months', 180], ['1 Year', 365]].forEach(p => ins.run(...p));
}

const getSetting = (k, def = '') => db.prepare('SELECT value FROM site_settings WHERE key=?').get(k)?.value ?? def;
const setSetting = (k, v) => db.prepare('INSERT OR REPLACE INTO site_settings(key,value) VALUES(?,?)').run(k, String(v));
const getPublicUrl = () => {
  if (config.PUBLIC_URL) return config.PUBLIC_URL;
  const v = getSetting('auto_public_url', '');
  return /^https?:\/\/[^/]+$/i.test(v) ? v : '';
};
if (getSetting('allow_signup', null) === null) setSetting('allow_signup', '1');
if (getSetting('default_signup_days', null) === null) setSetting('default_signup_days', '0');

const q = {
  adminById: db.prepare('SELECT * FROM admins WHERE id=?'),
  adminByUser: db.prepare('SELECT * FROM admins WHERE username=? COLLATE NOCASE'),
  adminBySession: db.prepare('SELECT * FROM admins WHERE session_id=?'),
  getAuth: db.prepare('SELECT value FROM wa_auth WHERE session_id=? AND key_id=?'),
  setAuth: db.prepare('INSERT OR REPLACE INTO wa_auth(session_id,key_id,value) VALUES(?,?,?)'),
  delAuth: db.prepare('DELETE FROM wa_auth WHERE session_id=? AND key_id=?'),
  clearAuth: db.prepare('DELETE FROM wa_auth WHERE session_id=?'),
  authCreds: db.prepare("SELECT session_id, value FROM wa_auth WHERE key_id='creds'"),
  listAuthPrefix: db.prepare("SELECT key_id, value FROM wa_auth WHERE session_id=? AND key_id LIKE ? ESCAPE '\\'"),
  incStat: db.prepare(`INSERT INTO req_stats(bucket,http_reqs,api_reqs,wa_msgs,wa_cmds,wa_guard,signups) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(bucket) DO UPDATE SET http_reqs=http_reqs+excluded.http_reqs, api_reqs=api_reqs+excluded.api_reqs,
    wa_msgs=wa_msgs+excluded.wa_msgs, wa_cmds=wa_cmds+excluded.wa_cmds, wa_guard=wa_guard+excluded.wa_guard, signups=signups+excluded.signups`),
  incAdminStats: db.prepare('UPDATE admins SET last_seen=?, req_count=req_count+?, wa_msgs=wa_msgs+?, wa_cmds=wa_cmds+?, guard_hits=guard_hits+? WHERE id=?'),
  incSessionStats: db.prepare('UPDATE admins SET last_seen=?, req_count=req_count+?, wa_msgs=wa_msgs+?, wa_cmds=wa_cmds+?, guard_hits=guard_hits+? WHERE session_id=?'),
  insActivity: db.prepare('INSERT INTO activity_log(admin_id,session_id,type,title,detail,actor,created) VALUES(?,?,?,?,?,?,?)'),
};
const getAuth = (sid, keyId) => q.getAuth.get(sid, keyId)?.value || null;
const setAuth = (sid, keyId, val) => q.setAuth.run(sid, keyId, val);
const clearAuth = sid => q.clearAuth.run(sid);
const listAuthCreds = () => q.authCreds.all();
function listAuthByType(sid, type) {
  const esc = String(type).replace(/[\\%_]/g, '\\$&') + '-';
  const rows = q.listAuthPrefix.all(sid, esc + '%');
  const skipPrefix = type === 'sender-key' ? 'sender-key-memory-' : null;
  return rows
    .filter(r => !skipPrefix || !r.key_id.startsWith(skipPrefix))
    .map(r => ({ id: r.key_id.slice(type.length + 1), value: r.value }));
}
const writeAuthKeysTx = db.transaction((sid, data, replacer) => {
  for (const category of Object.keys(data)) {
    const bucket = data[category];
    if (!bucket) continue;
    for (const keyId of Object.keys(bucket)) {
      const value = bucket[keyId];
      const fullKey = `${category}-${keyId}`;
      if (value !== null && value !== undefined) q.setAuth.run(sid, fullKey, JSON.stringify(value, replacer));
      else q.delAuth.run(sid, fullKey);
    }
  }
});
const writeAuthKeys = (...args) => (writeAuthKeysTx.immediate || writeAuthKeysTx)(...args);
const adminById = id => q.adminById.get(id);
const adminByUser = u => q.adminByUser.get(u);
const adminBySession = s => q.adminBySession.get(s);
const superAdmin = () => db.prepare("SELECT * FROM admins WHERE role='super' ORDER BY id LIMIT 1").get();
const isActive = a => !!a && !!a.active && (a.role === 'super' || a.expires_at === -1 || a.expires_at > now());
const gateway = a => { try { return JSON.parse(a.gateway || '{}'); } catch { return {}; } };
const setGateway = (id, g) => db.prepare('UPDATE admins SET gateway=? WHERE id=?').run(JSON.stringify(g), id);

function createAdmin({ username, password, name, phone = '', days = 0, hours = 0, role = 'admin', parentId = 0, unlimited = false }) {
  const cleanPhone = String(phone || '').replace(/\D/g, '').slice(0, 20);
  const d = Math.max(0, Math.floor(+days) || 0);
  const h = Math.max(0, Math.floor(+hours) || 0);
  const dur = ttlMs(d, h);
  const exp = role === 'super' ? 0 : (unlimited ? -1 : (dur ? now() + dur : 0));
  const t = now();
  const r = db.prepare('INSERT INTO admins(username,pass,name,phone,role,parent_id,session_id,expires_at,created,last_seen) VALUES(?,?,?,?,?,?,?,?,?,?)')
    .run(username, hashPw(password), name || username, cleanPhone, role, Math.floor(+parentId) || 0, rid(8), exp, t, t);
  if (dur && !unlimited) db.prepare('INSERT INTO sub_log(admin_id,days,hours,note,created) VALUES(?,?,?,?,?)').run(r.lastInsertRowid, d, h, 'created', t);
  return adminById(r.lastInsertRowid);
}
// Extend from today, or from the current expiry if the subscription is still running (or switch to unlimited).
function extendAdmin(id, days = 0, note = '', unlimited = false, hours = 0) {
  const a = adminById(id); if (!a) return null;
  if (unlimited) {
    db.prepare('UPDATE admins SET expires_at=-1 WHERE id=?').run(id);
    db.prepare('INSERT INTO sub_log(admin_id,days,hours,note,created) VALUES(?,?,?,?,?)').run(id, 0, 0, note || 'unlimited', now());
    return adminById(id);
  }
  const d = Math.max(0, Math.floor(+days) || 0);
  const h = Math.max(0, Math.floor(+hours) || 0);
  const dur = ttlMs(d, h);
  const base = a.expires_at === -1 ? now() : Math.max(now(), a.expires_at || 0);
  db.prepare('UPDATE admins SET expires_at=? WHERE id=?').run(base + dur, id);
  db.prepare('INSERT INTO sub_log(admin_id,days,hours,note,created) VALUES(?,?,?,?,?)').run(id, d, h, note, now());
  return adminById(id);
}
function ensureSuper() {
  let a = adminByUser(config.SUPER_USER);
  if (!a) {
    const pw = config.SUPER_PASS || rid(6);
    createAdmin({ username: config.SUPER_USER, password: pw, name: 'Super Admin', role: 'super' });
    console.log(`\n=== Super admin created ===\n user: ${config.SUPER_USER}\n pass: ${pw}\n(change it by setting SUPER_PASS in .env and restarting)\n`);
  } else if (config.SUPER_PASS) {
    db.prepare('UPDATE admins SET pass=? WHERE id=?').run(hashPw(config.SUPER_PASS), a.id);
  }
}

// ---------- live request counters & activity history ----------
const recentHttp = [];
const recentWa = [];
let logInsertCount = 0;

function pruneWindow(arr, cutoff) {
  let i = 0;
  while (i < arr.length && arr[i] < cutoff) i++;
  if (i > 0) arr.splice(0, i);
}
const hourBucket = (ts = now()) => new Date(ts).toISOString().slice(0, 13);

function recordStat({ http = 0, api = 0, waMsg = 0, waCmd = 0, waGuard = 0, signup = 0, adminId = null, sessionId = '' } = {}) {
  const t = now();
  if (http > 0) {
    recentHttp.push(t);
    pruneWindow(recentHttp, t - 60000);
  }
  if (waMsg > 0) {
    recentWa.push(t);
    pruneWindow(recentWa, t - 60000);
  }
  try {
    const b = hourBucket(t);
    q.incStat.run(b, http, api, waMsg, waCmd, waGuard, signup);
    q.incStat.run('total', http, api, waMsg, waCmd, waGuard, signup);
    if (adminId) q.incAdminStats.run(t, http, waMsg, waCmd, waGuard, adminId);
    else if (sessionId) q.incSessionStats.run(t, http, waMsg, waCmd, waGuard, sessionId);
  } catch {}
}

function logActivity({ adminId = null, sessionId = '', type = 'info', title = '', detail = '', actor = '' } = {}) {
  try {
    let aid = adminId;
    if (!aid && sessionId) aid = adminBySession(sessionId)?.id || null;
    q.insActivity.run(
      aid,
      String(sessionId || ''),
      String(type).slice(0, 30),
      String(title).slice(0, 140),
      String(detail).slice(0, 300),
      String(actor).slice(0, 80),
      now()
    );
    if (++logInsertCount % 250 === 0) {
      db.prepare('DELETE FROM activity_log WHERE id < (SELECT COALESCE(MAX(id),0) - 5000 FROM activity_log)').run();
    }
  } catch {}
}

function listActivity({ adminId = null, type = '', search = '', limit = 100 } = {}) {
  const conds = [];
  const params = [];
  if (adminId) { conds.push('l.admin_id=?'); params.push(adminId); }
  if (type && type !== 'all') { conds.push('l.type=?'); params.push(type); }
  if (search) {
    const s = `%${search}%`;
    conds.push('(l.title LIKE ? OR l.detail LIKE ? OR l.actor LIKE ? OR COALESCE(a.username,\'\') LIKE ?)');
    params.push(s, s, s, s);
  }
  const where = conds.length ? 'WHERE ' + conds.join(' AND ') : '';
  const lim = Math.max(1, Math.min(300, Math.floor(+limit) || 100));
  return db.prepare(
    `SELECT l.*, COALESCE(a.username,'') username, COALESCE(a.name,'') account_name, COALESCE(a.role,'') account_role
     FROM activity_log l LEFT JOIN admins a ON a.id=l.admin_id ${where} ORDER BY l.created DESC, l.id DESC LIMIT ?`
  ).all(...params, lim);
}

function getTrafficStats() {
  const t = now();
  pruneWindow(recentHttp, t - 60000);
  pruneWindow(recentWa, t - 60000);
  const buckets = [];
  for (let i = 23; i >= 0; i--) buckets.push(hourBucket(t - i * 3600000));
  const minBucket = buckets[0];
  const rows = db.prepare("SELECT * FROM req_stats WHERE bucket!='total' AND bucket>=?").all(minBucket);
  const byBucket = new Map(rows.map(r => [r.bucket, r]));
  const hourly = buckets.map(b => {
    const r = byBucket.get(b) || {};
    return {
      bucket: b,
      label: b.slice(11, 13) + ':00',
      httpReqs: r.http_reqs || 0,
      apiReqs: r.api_reqs || 0,
      waMsgs: r.wa_msgs || 0,
      waCmds: r.wa_cmds || 0,
      waGuard: r.wa_guard || 0,
      signups: r.signups || 0,
    };
  });
  const sum = k => hourly.reduce((s, x) => s + x[k], 0);
  const tot = db.prepare("SELECT * FROM req_stats WHERE bucket='total'").get() || {};
  const lastH = hourly[hourly.length - 1] || {};
  return {
    rpm: recentHttp.length,
    waRpm: recentWa.length,
    lastHourReqs: lastH.httpReqs || 0,
    reqs24h: sum('httpReqs'),
    api24h: sum('apiReqs'),
    waMsgs24h: sum('waMsgs'),
    waCmds24h: sum('waCmds'),
    guardHits24h: sum('waGuard'),
    signups24h: sum('signups'),
    totalHttpReqs: tot.http_reqs || 0,
    totalApiReqs: tot.api_reqs || 0,
    totalWaMsgs: tot.wa_msgs || 0,
    totalWaCmds: tot.wa_cmds || 0,
    totalGuardHits: tot.wa_guard || 0,
    totalSignups: tot.signups || 0,
    hourly,
  };
}

const product = id => db.prepare('SELECT * FROM products WHERE id=?').get(id);
const stockCount = pid => db.prepare("SELECT COUNT(*) n FROM stock WHERE product_id=? AND status='available'").get(pid).n;
const order = id => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
function createOrder(o) {
  const id = 'O' + rid(4).toUpperCase();
  db.prepare('INSERT INTO orders(id,admin_id,product_id,chat_jid,amount,provider,created) VALUES(?,?,?,?,?,?,?)')
    .run(id, o.admin_id, o.product_id, o.chat_jid, o.amount, o.provider, now());
  logActivity({
    adminId: o.admin_id, type: 'order', title: `New Order ${id}`,
    detail: `${config.money(o.amount)} · ${o.provider || 'manual'} · +${String(o.chat_jid || '').split('@')[0]}`,
    actor: String(o.chat_jid || '').split('@')[0],
  });
  return order(id);
}

module.exports = {
  db, sqliteDriver: db._driver || 'sqlite', now, HOUR, DAY, ttlMs, fmtDuration, hashPw, checkPw, rid,
  adminById, adminByUser, adminBySession, superAdmin, isActive, gateway, setGateway,
  getSetting, setSetting, getPublicUrl, createAdmin, extendAdmin, ensureSuper,
  recordStat, logActivity, listActivity, getTrafficStats,
  product, stockCount, order, createOrder,
  getAuth, setAuth, clearAuth, listAuthCreds, listAuthByType, writeAuthKeys,
};
