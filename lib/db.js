// SQLite database: users/admins, plans, site settings, activity history, request metrics, store & WhatsApp auth.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const config = require('../config');
const MOBILE_CATALOG = require('./mobile_catalog');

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
const dbFile = path.join(config.DATA_DIR, 'ikickpro.db');
const restoreFile = dbFile + '.restore';
if (fs.existsSync(restoreFile)) {
  for (const sfx of ['', '-wal', '-shm']) {
    try { if (fs.existsSync(dbFile + sfx)) fs.unlinkSync(dbFile + sfx); } catch {}
  }
  fs.renameSync(restoreFile, dbFile);
  console.log('Restored staged database backup into', dbFile);
} else if (!fs.existsSync(dbFile)) {
  const legacyDir = path.resolve(__dirname, '..', 'data');
  const legacyDb = path.join(legacyDir, 'ikickpro.db');
  if (path.resolve(config.DATA_DIR) !== legacyDir && fs.existsSync(legacyDb)) {
    try {
      fs.cpSync(legacyDir, config.DATA_DIR, { recursive: true, errorOnExist: false });
      console.log(`Migrated existing data from ${legacyDir} -> ${config.DATA_DIR}`);
    } catch (e) {
      console.warn('Legacy data migration warning:', e.message);
    }
  }
}
const db = openDb(dbFile);
const checkpointDb = () => { try { db.pragma('wal_checkpoint(TRUNCATE)'); } catch {} };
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
  price REAL NOT NULL, days INTEGER DEFAULT 0, hours INTEGER DEFAULT 0, active INTEGER DEFAULT 1,
  item_type TEXT DEFAULT 'account', file_url TEXT DEFAULT '', file_password TEXT DEFAULT '', price_group_id INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS price_groups(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  price REAL NOT NULL,
  created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_pgroups_admin ON price_groups(admin_id, price ASC);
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
CREATE TABLE IF NOT EXISTS learn_guides(
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  code TEXT DEFAULT '',
  brand TEXT DEFAULT '',
  cpu TEXT DEFAULT '',
  tool_support TEXT DEFAULT '',
  repair_mode TEXT DEFAULT '',
  catalog_key TEXT DEFAULT '',
  body TEXT NOT NULL,
  is_global INTEGER DEFAULT 0,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS learn_tools(
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  is_global INTEGER DEFAULT 0,
  created INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learn_tools_owner_name ON learn_tools(admin_id, name COLLATE NOCASE);
CREATE TABLE IF NOT EXISTS learn_tool_support(
  id INTEGER PRIMARY KEY,
  admin_id INTEGER NOT NULL,
  guide_id INTEGER NOT NULL,
  tool_id INTEGER NOT NULL,
  is_global INTEGER DEFAULT 0,
  verified INTEGER DEFAULT 0,
  imei INTEGER DEFAULT 0,
  network INTEGER DEFAULT 0,
  demo INTEGER DEFAULT 0,
  frp INTEGER DEFAULT 0,
  baseband INTEGER DEFAULT 0,
  notes TEXT DEFAULT '',
  file_url TEXT DEFAULT '',
  updated INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS idx_learn_tool_support_owner_model_tool ON learn_tool_support(admin_id, guide_id, tool_id);
CREATE INDEX IF NOT EXISTS idx_orders_admin ON orders(admin_id, created);
CREATE INDEX IF NOT EXISTS idx_stock_prod ON stock(product_id, status);
CREATE INDEX IF NOT EXISTS idx_activity_created ON activity_log(created DESC);
CREATE INDEX IF NOT EXISTS idx_activity_admin ON activity_log(admin_id, created DESC);
CREATE INDEX IF NOT EXISTS idx_learn_admin ON learn_guides(admin_id, brand, title);

CREATE TABLE IF NOT EXISTS customer_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  phone TEXT NOT NULL,
  lid TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  balance REAL NOT NULL DEFAULT 0,
  total_added REAL NOT NULL DEFAULT 0,
  total_spent REAL NOT NULL DEFAULT 0,
  orders_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  last_msg_at INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  UNIQUE(admin_id, phone)
);
CREATE TABLE IF NOT EXISTS wallet_txns (
  id TEXT PRIMARY KEY,
  admin_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  phone TEXT NOT NULL,
  type TEXT NOT NULL,
  amount REAL NOT NULL,
  balance_after REAL NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  ref_id TEXT NOT NULL DEFAULT '',
  actor TEXT NOT NULL DEFAULT '',
  created INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_cust_admin_phone ON customer_accounts(admin_id, phone);
CREATE INDEX IF NOT EXISTS idx_cust_admin_lid ON customer_accounts(admin_id, lid);
CREATE INDEX IF NOT EXISTS idx_wtxn_admin_cust ON wallet_txns(admin_id, customer_id, created DESC);
CREATE INDEX IF NOT EXISTS idx_wtxn_admin_phone ON wallet_txns(admin_id, phone, created DESC);

CREATE TABLE IF NOT EXISTS firmware_links (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  admin_id INTEGER NOT NULL,
  url TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'Other',
  title TEXT NOT NULL DEFAULT '',
  password TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  source_chat TEXT NOT NULL DEFAULT '',
  sender_phone TEXT NOT NULL DEFAULT '',
  sender_name TEXT NOT NULL DEFAULT '',
  is_group INTEGER NOT NULL DEFAULT 0,
  created INTEGER NOT NULL,
  updated INTEGER NOT NULL,
  UNIQUE(admin_id, url)
);
CREATE INDEX IF NOT EXISTS idx_fwlinks_admin ON firmware_links(admin_id, updated DESC);
CREATE INDEX IF NOT EXISTS idx_fwlinks_prov ON firmware_links(admin_id, provider);

CREATE TABLE IF NOT EXISTS sold_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT UNIQUE NOT NULL,
  admin_id INTEGER NOT NULL,
  product_id INTEGER DEFAULT 0,
  product_name TEXT NOT NULL,
  item_type TEXT DEFAULT 'account',
  buyer_phone TEXT NOT NULL,
  cred_user TEXT DEFAULT '',
  cred_pass TEXT DEFAULT '',
  amount REAL NOT NULL DEFAULT 0,
  provider TEXT DEFAULT '',
  sold_at INTEGER NOT NULL,
  expires_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_soldhist_admin ON sold_history(admin_id, sold_at DESC);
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
if (!prodCols.has('item_type')) db.exec("ALTER TABLE products ADD COLUMN item_type TEXT DEFAULT 'account'");
if (!prodCols.has('file_url')) db.exec("ALTER TABLE products ADD COLUMN file_url TEXT DEFAULT ''");
if (!prodCols.has('file_password')) db.exec("ALTER TABLE products ADD COLUMN file_password TEXT DEFAULT ''");
if (!prodCols.has('price_group_id')) db.exec('ALTER TABLE products ADD COLUMN price_group_id INTEGER DEFAULT 0');
if (!prodCols.has('reseller_price')) db.exec('ALTER TABLE products ADD COLUMN reseller_price REAL DEFAULT 0');
const stockCols = new Set(db.prepare('PRAGMA table_info(stock)').all().map(r => r.name));
if (!stockCols.has('sold_at')) db.exec('ALTER TABLE stock ADD COLUMN sold_at INTEGER DEFAULT 0');

// Backfill any previously delivered orders into permanent sold_history (never pruned/deleted).
try {
  db.exec(`
    INSERT OR IGNORE INTO sold_history(order_id,admin_id,product_id,product_name,item_type,buyer_phone,cred_user,cred_pass,amount,provider,sold_at,expires_at)
    SELECT o.id, o.admin_id, o.product_id, COALESCE(p.name, 'Product'), COALESCE(p.item_type, 'account'),
           CASE WHEN instr(o.chat_jid, '@') > 0 THEN substr(o.chat_jid, 1, instr(o.chat_jid, '@') - 1) ELSE COALESCE(o.chat_jid, '') END,
           COALESCE(s.username, p.file_url, ''), COALESCE(s.password, p.file_password, ''),
           o.amount, COALESCE(o.provider, 'manual'), COALESCE(o.delivered_at, o.created), o.expires_at
    FROM orders o LEFT JOIN products p ON p.id=o.product_id LEFT JOIN stock s ON s.id=o.stock_id
    WHERE o.status='delivered'
  `);
} catch {}
const planCols = new Set(db.prepare('PRAGMA table_info(plans)').all().map(r => r.name));
if (!planCols.has('hours')) db.exec('ALTER TABLE plans ADD COLUMN hours INTEGER DEFAULT 0');
const subCols = new Set(db.prepare('PRAGMA table_info(sub_log)').all().map(r => r.name));
if (!subCols.has('hours')) db.exec('ALTER TABLE sub_log ADD COLUMN hours INTEGER DEFAULT 0');
const learnCols = new Set(db.prepare('PRAGMA table_info(learn_guides)').all().map(r => r.name));
if (learnCols.size && !learnCols.has('code')) db.exec("ALTER TABLE learn_guides ADD COLUMN code TEXT DEFAULT ''");
if (learnCols.size && !learnCols.has('tool_support')) db.exec("ALTER TABLE learn_guides ADD COLUMN tool_support TEXT DEFAULT ''");
if (learnCols.size && !learnCols.has('repair_mode')) db.exec("ALTER TABLE learn_guides ADD COLUMN repair_mode TEXT DEFAULT ''");
if (learnCols.size && !learnCols.has('catalog_key')) db.exec("ALTER TABLE learn_guides ADD COLUMN catalog_key TEXT DEFAULT ''");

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
if (getSetting('admin_contact_phone', null) === null) setSetting('admin_contact_phone', '903076055810');
const getAdminContact = () => {
  const digits = String(getSetting('admin_contact_phone', '903076055810') || '903076055810').replace(/\D/g, '');
  return '+' + (digits || '903076055810');
};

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
  } else if (config.SUPER_PASS && !checkPw(config.SUPER_PASS, a.pass)) {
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

const getLearn = id => db.prepare('SELECT * FROM learn_guides WHERE id=?').get(id);

function listLearn(adminId, { q = '', brand = '', includeGlobal = true } = {}) {
  const rows = includeGlobal
    ? db.prepare('SELECT * FROM learn_guides WHERE admin_id=? OR is_global=1 ORDER BY brand COLLATE NOCASE ASC, title COLLATE NOCASE ASC').all(adminId)
    : db.prepare('SELECT * FROM learn_guides WHERE admin_id=? ORDER BY brand COLLATE NOCASE ASC, title COLLATE NOCASE ASC').all(adminId);
  const bf = String(brand || '').trim().toLowerCase();
  const qf = String(q || '').trim().toLowerCase();
  return rows.filter(r => {
    if (bf) {
      const rb = String(r.brand || '').trim().toLowerCase();
      if (bf === 'other') { if (rb) return false; }
      else if (rb !== bf) return false;
    }
    if (qf) {
      const hay = `${r.brand} ${r.title} ${r.code} ${r.cpu} ${r.tool_support || ''} ${r.repair_mode || ''} ${r.body}`.toLowerCase();
      if (!hay.includes(qf)) return false;
    }
    return true;
  });
}

function listLearnBrands(adminId, includeGlobal = true) {
  const rows = listLearn(adminId, { includeGlobal });
  const counts = new Map();
  for (const r of rows) {
    const b = String(r.brand || '').trim() || 'Other';
    counts.set(b, (counts.get(b) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([brand, count]) => ({ brand, count }))
    .sort((a, b) => {
      if (a.brand === 'Other' && b.brand !== 'Other') return 1;
      if (b.brand === 'Other' && a.brand !== 'Other') return -1;
      return a.brand.localeCompare(b.brand, undefined, { sensitivity: 'base' });
    });
}

function searchLearn(adminId, query) {
  const raw = String(query || '').trim().toLowerCase();
  if (!raw) return [];
  const rows = listLearn(adminId, { includeGlobal: true });
  // Prefer own admin rows over global when scores tie
  const sortOwn = (a, b) => (a.admin_id === adminId ? 0 : 1) - (b.admin_id === adminId ? 0 : 1);

  const exact = rows
    .filter(r => r.title.toLowerCase() === raw || (r.code && r.code.toLowerCase() === raw))
    .sort(sortOwn);
  if (exact.length) return [exact[0]];

  const tokens = raw.split(/\s+/).filter(Boolean);
  const scored = [];
  for (const r of rows) {
    const tLow = r.title.toLowerCase();
    const cLow = String(r.code || '').toLowerCase();
    const bLow = String(r.brand || '').toLowerCase();
    const cpuLow = String(r.cpu || '').toLowerCase();
    const supportLow = String(r.tool_support || '').toLowerCase();
    const modeLow = String(r.repair_mode || '').toLowerCase();
    const hay = `${bLow} ${tLow} ${cLow} ${cpuLow} ${supportLow} ${modeLow}`;
    if (!tokens.every(tk => hay.includes(tk))) continue;
    let score = 1;
    if (cLow && cLow.startsWith(raw)) score = 5;
    else if (tLow.startsWith(raw)) score = 4;
    else if (cLow && cLow.includes(raw)) score = 3;
    else if (tLow.includes(raw)) score = 2;
    scored.push({ r, score });
  }
  scored.sort((a, b) => b.score - a.score || sortOwn(a.r, b.r) || a.r.title.localeCompare(b.r.title));
  return scored.slice(0, 25).map(x => x.r);
}

function upsertLearn({ admin_id, title, code = '', brand = '', cpu = '', tool_support = '', repair_mode = '', body, is_global = 0 }) {
  const cleanTitle = String(title || '').trim().slice(0, 120);
  const cleanCode = String(code || '').trim().slice(0, 40);
  const cleanBrand = String(brand || '').trim().slice(0, 40);
  const cleanCpu = String(cpu || '').trim().slice(0, 60);
  const cleanToolSupport = String(tool_support || '').trim().slice(0, 1000);
  const cleanRepairMode = String(repair_mode || '').trim().slice(0, 120);
  const cleanBody = String(body || '').trim().slice(0, 8000);
  if (!cleanTitle) throw new Error('Model title is required');
  const t = now();
  const glob = is_global ? 1 : 0;
  const ex = db.prepare('SELECT * FROM learn_guides WHERE admin_id=? AND LOWER(title)=LOWER(?) AND LOWER(brand)=LOWER(?)').get(admin_id, cleanTitle, cleanBrand);
  if (ex) {
    db.prepare("UPDATE learn_guides SET title=?, code=?, brand=?, cpu=?, tool_support=?, repair_mode=?, catalog_key='', body=?, is_global=?, updated=? WHERE id=?")
      .run(cleanTitle, cleanCode, cleanBrand, cleanCpu, cleanToolSupport, cleanRepairMode, cleanBody, glob, t, ex.id);
    return { row: getLearn(ex.id), updated: true };
  }
  const res = db.prepare('INSERT INTO learn_guides(admin_id,title,code,brand,cpu,tool_support,repair_mode,body,is_global,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?)')
    .run(admin_id, cleanTitle, cleanCode, cleanBrand, cleanCpu, cleanToolSupport, cleanRepairMode, cleanBody, glob, t, t);
  return { row: getLearn(res.lastInsertRowid), updated: false };
}

function updateLearn(id, adminId, { title, code = '', brand = '', cpu = '', tool_support = '', repair_mode = '', body, is_global = 0 }) {
  const ex = getLearn(id);
  if (!ex || ex.admin_id !== adminId) return null;
  const cleanTitle = String(title ?? ex.title).trim().slice(0, 120);
  const cleanCode = String(code ?? ex.code).trim().slice(0, 40);
  const cleanBrand = String(brand ?? ex.brand).trim().slice(0, 40);
  const cleanCpu = String(cpu ?? ex.cpu).trim().slice(0, 60);
  const cleanToolSupport = String(tool_support ?? ex.tool_support ?? '').trim().slice(0, 1000);
  const cleanRepairMode = String(repair_mode ?? ex.repair_mode ?? '').trim().slice(0, 120);
  const cleanBody = String(body ?? ex.body).trim().slice(0, 8000);
  if (!cleanTitle) throw new Error('Model title is required');
  db.prepare("UPDATE learn_guides SET title=?, code=?, brand=?, cpu=?, tool_support=?, repair_mode=?, catalog_key='', body=?, is_global=?, updated=? WHERE id=? AND admin_id=?")
    .run(cleanTitle, cleanCode, cleanBrand, cleanCpu, cleanToolSupport, cleanRepairMode, cleanBody, is_global ? 1 : 0, now(), ex.id, adminId);
  return getLearn(ex.id);
}

function deleteLearn(id, adminId) {
  const r = db.prepare('DELETE FROM learn_guides WHERE id=? AND admin_id=?').run(id, adminId);
  return r.changes > 0;
}

const bulkUpsertLearnTx = db.transaction((adminId, items, defaultGlobal = 0) => {
  let saved = 0, inserted = 0, updated = 0;
  for (const it of items) {
    if (!it || !String(it.title || '').trim()) continue;
    const r = upsertLearn({
      admin_id: adminId,
      title: it.title,
      code: it.code || '',
      brand: it.brand || '',
      cpu: it.cpu || '',
      tool_support: it.tool_support || '',
      repair_mode: it.repair_mode || '',
      body: it.body,
      is_global: it.is_global !== undefined ? (it.is_global ? 1 : 0) : (defaultGlobal ? 1 : 0),
    });
    saved++;
    if (r.updated) updated++;
    else inserted++;
  }
  return { saved, inserted, updated };
});
const bulkUpsertLearn = (...args) => (bulkUpsertLearnTx.immediate || bulkUpsertLearnTx)(...args);

function listLearnTools(adminId) {
  return db.prepare('SELECT * FROM learn_tools WHERE admin_id=? OR is_global=1 ORDER BY name COLLATE NOCASE').all(adminId);
}

function seedDefaultLearnTools() {
  const superAdminRow = db.prepare("SELECT * FROM admins WHERE role='super' ORDER BY id ASC LIMIT 1").get();
  if (!superAdminRow) return 0;
  const defaults = ['UMT Pro', 'CM2 (Infinity)', 'Hydra Tool', 'Z3X', 'EFT Pro', 'Miracle', 'SP Flash Tool'];
  const exists = db.prepare('SELECT 1 FROM learn_tools WHERE admin_id=? AND name=? COLLATE NOCASE');
  const insert = db.prepare('INSERT INTO learn_tools(admin_id,name,is_global,created) VALUES(?,?,1,?)');
  let inserted = 0;
  const seed = db.transaction(() => {
    for (const name of defaults) {
      if (exists.get(superAdminRow.id, name)) continue;
      insert.run(superAdminRow.id, name, now());
      inserted++;
    }
    return inserted;
  });
  return (seed.immediate || seed)();
}

function addLearnTool(adminId, name, isGlobal = 0) {
  const cleanName = String(name || '').trim().slice(0, 80);
  if (!cleanName) throw new Error('Tool name is required');
  const existing = db.prepare('SELECT * FROM learn_tools WHERE admin_id=? AND name=? COLLATE NOCASE').get(adminId, cleanName);
  if (existing) return existing;
  const result = db.prepare('INSERT INTO learn_tools(admin_id,name,is_global,created) VALUES(?,?,?,?)')
    .run(adminId, cleanName, isGlobal ? 1 : 0, now());
  return db.prepare('SELECT * FROM learn_tools WHERE id=?').get(result.lastInsertRowid);
}

function deleteLearnTool(id, adminId, isSuper = false) {
  const tool = db.prepare('SELECT * FROM learn_tools WHERE id=?').get(id);
  if (!tool || (tool.admin_id !== adminId && !(isSuper && tool.is_global))) return false;
  const remove = db.transaction(() => {
    db.prepare('DELETE FROM learn_tool_support WHERE tool_id=?').run(id);
    db.prepare('DELETE FROM learn_tools WHERE id=?').run(id);
  });
  (remove.immediate || remove)();
  return true;
}

function listLearnToolSupport(adminId) {
  return db.prepare('SELECT * FROM learn_tool_support WHERE admin_id=? OR is_global=1 ORDER BY tool_id').all(adminId);
}

function deleteLearnToolSupport(adminId, guideId, toolId) {
  const result = db.prepare('DELETE FROM learn_tool_support WHERE admin_id=? AND guide_id=? AND tool_id=?')
    .run(adminId, guideId, toolId);
  return result.changes > 0;
}

function saveLearnToolSupport(adminId, guideId, toolId, support = {}, isGlobal = 0) {
  const fields = ['verified', 'imei', 'network', 'demo', 'frp', 'baseband'];
  const values = fields.map(key => support[key] ? 1 : 0);
  const notes = String(support.notes || '').trim().slice(0, 1000);
  const fileUrl = String(support.file_url || '').trim().slice(0, 500);
  const timestamp = now();
  db.prepare(`INSERT INTO learn_tool_support(admin_id,guide_id,tool_id,is_global,verified,imei,network,demo,frp,baseband,notes,file_url,updated)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(admin_id,guide_id,tool_id) DO UPDATE SET
    is_global=excluded.is_global,verified=excluded.verified,imei=excluded.imei,network=excluded.network,
    demo=excluded.demo,frp=excluded.frp,baseband=excluded.baseband,notes=excluded.notes,file_url=excluded.file_url,updated=excluded.updated`)
    .run(adminId, guideId, toolId, isGlobal ? 1 : 0, ...values, notes, fileUrl, timestamp);
  return db.prepare('SELECT * FROM learn_tool_support WHERE admin_id=? AND guide_id=? AND tool_id=?').get(adminId, guideId, toolId);
}

function seedInternationalMobileCatalog() {
  const superAdminRow = db.prepare("SELECT * FROM admins WHERE role='super' ORDER BY id ASC LIMIT 1").get();
  if (!superAdminRow) return { saved: 0, inserted: 0, updated: 0 };
  const find = db.prepare('SELECT id,catalog_key,cpu,tool_support,repair_mode,body FROM learn_guides WHERE admin_id=? AND LOWER(title)=LOWER(?) AND LOWER(brand)=LOWER(?)');
  const insert = db.prepare('INSERT INTO learn_guides(admin_id,title,code,brand,cpu,tool_support,repair_mode,catalog_key,body,is_global,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)');
  const enrich = db.prepare('UPDATE learn_guides SET cpu=?,tool_support=?,repair_mode=?,catalog_key=?,body=?,updated=? WHERE id=?');
  const replaceLegacy = db.prepare("UPDATE learn_guides SET tool_support=?,repair_mode=?,catalog_key='international-2023-v2',body=?,updated=? WHERE id=?");
  const legacySources = [
    'UMT: https://ultimate-multitool.com/',
    'Z3X: https://z3x-team.com/',
    'EFT: https://eftpro.com/',
    'Miracle: https://www.miraclebox.com/',
    'Infinity CM2: https://infinity-box.com/',
    'Hydra: https://hydra-tool.com/',
    'SP Flash Tool: https://spflashtool.com/',
  ];
  const legacyFooter = `\n\nFRP/Unlock Safety:\n- FRP is supported only on devices you own or are authorized to repair.\n- The exact model, CPU, region, firmware, bootloader, KG/RL status, and security patch must match.\n- If the vendor support list is absent or the tool is not officially listed, mark status as NOT VERIFIED.\n\nOfficial vendor/model support pages:\n${legacySources.join('\n')}`;
  const legacyMethods = [
    '1. Back up data. 2. Verify the exact model and bootloader status. 3. Enter Download Mode: hold Volume Up/Down with USB, or use the model-specific key combo. 4. Install matching Samsung/Odin drivers. 5. Use Z3X or UMT only for operations listed in the official support table for that model and firmware. 6. For flashing, use the exact region/CSC firmware and follow the tool vendor warning for anti-rollback and KG/RL state.',
    '1. Back up data and verify the exact SoC, DA/loader, and build. 2. Install matching chipset and USB drivers. 3. Enter Preloader/BROM/Download Mode using the official model procedure. 4. In SP Flash Tool, CM2 MTK, UMT MTK, or Hydra, load only the matching DA and scatter/firmware package. 5. Confirm FRP/authentication support for the current DA/security patch before writing; never use a mismatched scatter or preloader.',
    '1. Back up data and verify exact model, region, SoC, bootloader, and security patch. 2. Install the OEM and chipset/Qualcomm drivers. 3. Enter the official Fastboot, Recovery, EDL, or test-point mode. 4. Use UMT, CM2, Hydra, Z3X, EFT, or Miracle only if that exact model/firmware appears in the vendor support list. 5. Load the matching loader/firehose and firmware; stop if authorization, antirollback, or signature checks fail.',
  ];
  const isLegacyGeneratedBody = body => legacyMethods.some(method => body === method + legacyFooter);
  let saved = 0, inserted = 0, updated = 0;
  const seed = db.transaction(() => {
    const timestamp = now();
    for (const item of MOBILE_CATALOG) {
      const exists = find.get(superAdminRow.id, item.title, item.brand);
      if (!exists) {
        insert.run(superAdminRow.id, item.title, item.code || '', item.brand, item.cpu || '', item.tool_support || '', item.repair_mode || '', 'international-2023-v2', item.body, 1, timestamp, timestamp);
        saved++;
        inserted++;
      } else if (exists.catalog_key === 'international-2023-v1' &&
        isLegacyGeneratedBody(String(exists.body || ''))) {
        replaceLegacy.run(item.tool_support || '', item.repair_mode || '', item.body, timestamp, exists.id);
        saved++;
        updated++;
      } else if (!exists.catalog_key) {
        const body = String(exists.body || '');
        const cpu = String(exists.cpu || '');
        const mode = String(exists.repair_mode || '');
        const support = String(exists.tool_support || '');
        const oldPlaceholder = body.startsWith('Catalog entry for') &&
          cpu === 'Exact SoC/CPU: verify required' &&
          mode.startsWith('Verify exact mode:') &&
          (support.startsWith('UMT Pro: verify required') || support.startsWith('UMT: verify required'));
        if (oldPlaceholder) {
          enrich.run(item.cpu || '', item.tool_support || '', item.repair_mode || '', 'international-2023-v2', item.body, timestamp, exists.id);
          saved++;
          updated++;
        }
      }
    }
    return { saved, inserted, updated };
  });
  return (seed.immediate || seed)();
}

// ---------- per-number customer accounts & wallet ----------
const roundMoney = n => Math.round((Number(n) || 0) * 100) / 100;
function normPhone(input) {
  const s = String(input || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  return (s.length >= 5 && s.length <= 20) ? s : '';
}

function getCustomerAccount(adminId, phoneOrLid) {
  const digits = normPhone(phoneOrLid);
  if (!adminId || !digits) return null;
  return db.prepare("SELECT * FROM customer_accounts WHERE admin_id=? AND (phone=? OR (lid!='' AND lid=?)) ORDER BY CASE WHEN phone=? THEN 0 ELSE 1 END LIMIT 1")
    .get(adminId, digits, digits, digits) || null;
}

const ensureCustomerAccount = db.transaction((adminId, { phone = '', lid = '', label = '', touchMsg = false } = {}) => {
  if (!adminId) return null;
  const p = normPhone(phone);
  const l = normPhone(lid);
  if (!p && !l) return null;
  const t = now();
  const cleanLabel = String(label || '').trim().slice(0, 80);

  let row = p ? db.prepare('SELECT * FROM customer_accounts WHERE admin_id=? AND phone=?').get(adminId, p) : null;
  if (!row && l) {
    row = db.prepare("SELECT * FROM customer_accounts WHERE admin_id=? AND (lid=? OR phone=?) ORDER BY CASE WHEN lid=? THEN 0 ELSE 1 END LIMIT 1").get(adminId, l, l, l);
    if (row && p && row.phone === l && p !== l) {
      db.prepare('UPDATE customer_accounts SET phone=?, lid=?, updated=? WHERE id=?').run(p, l, t, row.id);
      row = db.prepare('SELECT * FROM customer_accounts WHERE id=?').get(row.id);
    }
  }
  if (!row) {
    const keyPhone = p || l;
    const lidVal = l || (String(phone || '').endsWith('@lid') ? keyPhone : '');
    const info = db.prepare(
      'INSERT INTO customer_accounts(admin_id,phone,lid,label,balance,total_added,total_spent,orders_count,active,last_msg_at,created,updated) VALUES(?,?,?,?,0,0,0,0,1,?,?,?)'
    ).run(adminId, keyPhone, lidVal, cleanLabel, touchMsg ? t : 0, t, t);
    return { account: db.prepare('SELECT * FROM customer_accounts WHERE id=?').get(info.lastInsertRowid), created: true };
  }

  const nextLid = (l && !row.lid) ? l : row.lid;
  const nextLabel = (cleanLabel && !row.label) ? cleanLabel : row.label;
  const nextMsgAt = touchMsg ? t : row.last_msg_at;
  if (nextLid !== row.lid || nextLabel !== row.label || nextMsgAt !== row.last_msg_at) {
    db.prepare('UPDATE customer_accounts SET lid=?, label=?, last_msg_at=?, updated=? WHERE id=?').run(nextLid, nextLabel, nextMsgAt, touchMsg ? t : row.updated, row.id);
    row = db.prepare('SELECT * FROM customer_accounts WHERE id=?').get(row.id);
  }
  return { account: row, created: false };
});

function listCustomerAccounts(adminId, { q = '', limit = 200 } = {}) {
  const rows = db.prepare('SELECT * FROM customer_accounts WHERE admin_id=? ORDER BY updated DESC, id DESC LIMIT ?')
    .all(adminId, Math.max(1, Math.min(500, Math.floor(+limit) || 200)));
  const s = String(q || '').trim().toLowerCase();
  if (!s) return rows;
  const sd = s.replace(/\D/g, '');
  return rows.filter(r => r.phone.includes(s) || (sd && r.phone.includes(sd)) || (r.label || '').toLowerCase().includes(s) || (r.lid || '').includes(s));
}

function listWalletTxns(adminId, { customerId = null, phone = '', limit = 100 } = {}) {
  const lim = Math.max(1, Math.min(300, Math.floor(+limit) || 100));
  if (customerId) {
    return db.prepare('SELECT * FROM wallet_txns WHERE admin_id=? AND customer_id=? ORDER BY created DESC, id DESC LIMIT ?').all(adminId, customerId, lim);
  }
  const p = normPhone(phone);
  if (p) {
    return db.prepare('SELECT * FROM wallet_txns WHERE admin_id=? AND phone=? ORDER BY created DESC, id DESC LIMIT ?').all(adminId, p, lim);
  }
  return db.prepare('SELECT * FROM wallet_txns WHERE admin_id=? ORDER BY created DESC, id DESC LIMIT ?').all(adminId, lim);
}

const adjustCustomerBalance = db.transaction(({ adminId, phone, lid = '', label = '', amount, mode = 'add', note = '', actor = '', refId = '' }) => {
  const amt = roundMoney(amount);
  if (!Number.isFinite(amt) || amt <= 0) return { error: 'Amount must be greater than 0' };
  const ensured = ensureCustomerAccount(adminId, { phone, lid, label });
  if (!ensured?.account) return { error: 'Enter a valid WhatsApp phone number with country code' };
  const acc = ensured.account;
  const t = now();
  const isDeduct = mode === 'deduct' || mode === 'sub';
  if (isDeduct && roundMoney(acc.balance) + 1e-9 < amt) {
    return { error: `Insufficient balance (current: ${config.money(acc.balance)})`, insufficient: true, account: acc };
  }
  const delta = isDeduct ? -amt : amt;
  const newBal = roundMoney(acc.balance + delta);
  const nextAdded = isDeduct ? acc.total_added : roundMoney(acc.total_added + amt);
  db.prepare('UPDATE customer_accounts SET balance=?, total_added=?, updated=? WHERE id=?').run(newBal, nextAdded, t, acc.id);
  const txId = 'W' + rid(5).toUpperCase();
  const cleanNote = String(note || (isDeduct ? 'Admin deduction' : 'Admin top-up')).trim().slice(0, 140);
  db.prepare(
    'INSERT INTO wallet_txns(id,admin_id,customer_id,phone,type,amount,balance_after,note,ref_id,actor,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
  ).run(txId, adminId, acc.id, acc.phone, isDeduct ? 'debit' : 'credit', delta, newBal, cleanNote, String(refId || '').slice(0, 60), String(actor || '').slice(0, 60), t);

  logActivity({
    adminId, type: 'wallet',
    title: `${isDeduct ? 'Deducted' : 'Added'} ${config.money(amt)} ${isDeduct ? 'from' : 'to'} +${acc.phone}`,
    detail: `New Balance: ${config.money(newBal)}${cleanNote ? ' · ' + cleanNote : ''}`,
    actor: actor || ('+' + acc.phone),
  });
  return {
    ok: true,
    created: ensured.created,
    delta,
    account: db.prepare('SELECT * FROM customer_accounts WHERE id=?').get(acc.id),
    txn: db.prepare('SELECT * FROM wallet_txns WHERE id=?').get(txId),
  };
});

function setCustomerAccountActive(adminId, customerId, active) {
  const row = db.prepare('SELECT * FROM customer_accounts WHERE id=? AND admin_id=?').get(customerId, adminId);
  if (!row) return null;
  db.prepare('UPDATE customer_accounts SET active=?, updated=? WHERE id=? AND admin_id=?').run(active ? 1 : 0, now(), customerId, adminId);
  return db.prepare('SELECT * FROM customer_accounts WHERE id=?').get(customerId);
}

const deleteCustomerAccount = db.transaction((adminId, customerId) => {
  const row = db.prepare('SELECT * FROM customer_accounts WHERE id=? AND admin_id=?').get(customerId, adminId);
  if (!row) return false;
  db.prepare('DELETE FROM wallet_txns WHERE customer_id=? AND admin_id=?').run(customerId, adminId);
  db.prepare('DELETE FROM customer_accounts WHERE id=? AND admin_id=?').run(customerId, adminId);
  return true;
});

// ---------- client vs reseller pricing ----------
// A buyer is a reseller when their WhatsApp number matches an active account in this store owner's Resellers tab.
function isResellerPhone(adminId, ...phones) {
  const q = db.prepare(`SELECT 1 FROM admins r WHERE r.phone=? AND r.role IN ('admin','reseller') AND r.active=1
    AND (r.expires_at=-1 OR r.expires_at>?)
    AND (r.parent_id=? OR (r.parent_id=0 AND EXISTS(SELECT 1 FROM admins s WHERE s.id=? AND s.role='super')))`);
  return phones.map(normPhone).filter(Boolean).some(ph => !!q.get(ph, now(), adminId, adminId));
}
// Returns a copy of the product with `price` set to what this buyer pays. Blank reseller price = client price.
function priceFor(adminId, p, ...phones) {
  if (!p || !(p.reseller_price > 0) || !isResellerPhone(adminId, ...phones)) return p;
  return { ...p, price: p.reseller_price };
}

const buyWithWalletTx = db.transaction(({ adminId, phone, lid = '', chatJid, buyerPhone = '', productId, label = '', actor = '' }) => {
  const ensured = ensureCustomerAccount(adminId, { phone, lid, label });
  if (!ensured?.account) return { err: 'Could not resolve your phone account' };
  const acc = ensured.account;
  if (!acc.active) return { err: 'Your wallet account is suspended. Please contact the admin.', suspended: true, account: acc };

  const raw = product(productId);
  if (!raw || raw.admin_id !== adminId) return { err: 'Tool/product not found' };
  const p = priceFor(adminId, raw, acc.phone, buyerPhone);
  const isFile = p.item_type === 'file';
  let s = null;
  if (isFile) {
    if (!p.file_url) return { err: 'File download link is missing for this product' };
  } else {
    s = db.prepare("SELECT * FROM stock WHERE product_id=? AND status='available' ORDER BY id LIMIT 1").get(p.id);
    if (!s) return { nostock: true, p, account: acc };
  }

  const price = roundMoney(p.price);
  const bal = roundMoney(acc.balance);
  if (bal + 1e-9 < price) {
    return { insufficient: true, p, account: acc, need: roundMoney(price - bal), stockAvailable: isFile ? 1 : stockCount(p.id) };
  }

  const t = now();
  const newBal = roundMoney(bal - price);
  const durMs = isFile ? 0 : ttlMs(p.days, p.hours);
  const orderId = 'O' + rid(4).toUpperCase();
  const exp = durMs ? t + durMs : null;

  db.prepare('UPDATE customer_accounts SET balance=?, total_spent=?, orders_count=orders_count+1, updated=? WHERE id=?')
    .run(newBal, roundMoney(acc.total_spent + price), t, acc.id);
  db.prepare('INSERT INTO orders(id,admin_id,product_id,chat_jid,amount,provider,created) VALUES(?,?,?,?,?,?,?)')
    .run(orderId, adminId, p.id, chatJid || (acc.phone + '@s.whatsapp.net'), price, 'wallet', t);
  if (s) db.prepare("UPDATE stock SET status='sold', order_id=?, sold_at=? WHERE id=?").run(orderId, t, s.id);
  db.prepare("UPDATE orders SET status='delivered', paid_at=?, delivered_at=?, stock_id=?, expires_at=? WHERE id=?")
    .run(t, t, s ? s.id : null, exp, orderId);
  const deliveredOrder = order(orderId);
  recordSoldHistory(deliveredOrder, p, s, buyerPhone || acc.phone);

  const txId = 'W' + rid(5).toUpperCase();
  db.prepare(
    'INSERT INTO wallet_txns(id,admin_id,customer_id,phone,type,amount,balance_after,note,ref_id,actor,created) VALUES(?,?,?,?,?,?,?,?,?,?,?)'
  ).run(txId, adminId, acc.id, acc.phone, 'purchase', -price, newBal, `${isFile ? 'Bought File' : 'Bought'} ${p.name}`, orderId, actor || ('+' + acc.phone), t);

  logActivity({
    adminId, type: 'order',
    title: `Wallet Order ${orderId} (${p.name})`,
    detail: `${config.money(price)} deducted from +${acc.phone} · Rem: ${config.money(newBal)}`,
    actor: '+' + acc.phone,
  });

  return {
    ok: true,
    isFile,
    o: deliveredOrder,
    p,
    s: s ? db.prepare('SELECT * FROM stock WHERE id=?').get(s.id) : null,
    account: db.prepare('SELECT * FROM customer_accounts WHERE id=?').get(acc.id),
    txn: db.prepare('SELECT * FROM wallet_txns WHERE id=?').get(txId),
    balanceBefore: bal,
    balanceAfter: newBal,
  };
});

// ---------- permanent sold-out history & automatic local safety backups (never deleted) ----------
function recordSoldHistory(o, p, s, buyerPhone = '') {
  if (!o) return;
  const buyer = normPhone(buyerPhone) || String(o.chat_jid || '').split('@')[0];
  const isFile = p?.item_type === 'file';
  const credUser = isFile ? (p?.file_url || '') : (s?.username || '');
  const credPass = isFile ? (p?.file_password || '') : (s?.password || '');
  db.prepare(
    `INSERT OR IGNORE INTO sold_history(order_id,admin_id,product_id,product_name,item_type,buyer_phone,cred_user,cred_pass,amount,provider,sold_at,expires_at)
     VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`
  ).run(o.id, o.admin_id, o.product_id || 0, p?.name || 'Product', isFile ? 'file' : 'account', buyer, credUser, credPass, o.amount || 0, o.provider || 'manual', o.delivered_at || now(), o.expires_at || null);
}

function listSoldHistory(adminId, { q = '', type = 'all', limit = 500 } = {}) {
  const all = db.prepare('SELECT * FROM sold_history WHERE admin_id=? ORDER BY sold_at DESC, id DESC LIMIT ?')
    .all(adminId, Math.max(1, Math.min(2000, Math.floor(+limit) || 500)));
  const qf = String(q || '').trim().toLowerCase();
  const tf = String(type || 'all').toLowerCase();
  const history = all.filter(r => {
    if (tf !== 'all' && r.item_type !== tf) return false;
    if (qf) {
      const hay = `${r.order_id} ${r.product_name} ${r.buyer_phone} ${r.cred_user} ${r.provider}`.toLowerCase();
      if (!hay.includes(qf)) return false;
    }
    return true;
  });

  // Sold-out tool accounts: active account products with 0 available stock and >= 1 sold
  const acctProds = db.prepare("SELECT * FROM products WHERE admin_id=? AND active=1 AND COALESCE(item_type,'account')='account' ORDER BY id DESC").all(adminId);
  const soldOutTools = [];
  for (const p of acctProds) {
    const avail = stockCount(p.id);
    const soldCnt = db.prepare("SELECT COUNT(*) n, MAX(sold_at) last_at FROM stock WHERE product_id=? AND status='sold'").get(p.id);
    if (avail === 0 && (soldCnt?.n || 0) > 0) {
      const lastHist = db.prepare('SELECT MAX(sold_at) t FROM sold_history WHERE admin_id=? AND product_id=?').get(adminId, p.id);
      soldOutTools.push({
        id: p.id,
        name: p.name,
        price: p.price,
        days: p.days,
        hours: p.hours,
        sold: soldCnt.n,
        last_sold_at: soldCnt.last_at || lastHist?.t || 0,
      });
    }
  }
  const totalRevenue = all.reduce((s, r) => s + (Number(r.amount) || 0), 0);
  return { history, soldOutTools, totalSold: all.length, totalRevenue: roundMoney(totalRevenue) };
}

function saveRollingBackup(minAgeMs = 6 * HOUR) {
  try {
    checkpointDb();
    if (!fs.existsSync(dbFile)) return null;
    const bakDir = path.join(config.DATA_DIR, 'auto-backups');
    fs.mkdirSync(bakDir, { recursive: true });
    const existing = fs.readdirSync(bakDir).filter(f => f.startsWith('ikickpro-auto-') && f.endsWith('.db')).sort();
    if (existing.length && minAgeMs > 0) {
      const latestSt = fs.statSync(path.join(bakDir, existing[existing.length - 1]));
      if (Date.now() - latestSt.mtimeMs < minAgeMs) return null;
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outPath = path.join(bakDir, `ikickpro-auto-${stamp}.db`);
    fs.copyFileSync(dbFile, outPath);
    while (existing.length >= 5) {
      const oldest = existing.shift();
      try { fs.unlinkSync(path.join(bakDir, oldest)); } catch {}
    }
    return outPath;
  } catch { return null; }
}

// ---------- preset price groups for paid files ----------
const listPriceGroups = adminId =>
  db.prepare('SELECT * FROM price_groups WHERE admin_id=? ORDER BY price ASC, id ASC').all(adminId);
const getPriceGroup = (adminId, id) =>
  db.prepare('SELECT * FROM price_groups WHERE id=? AND admin_id=?').get(id, adminId) || null;
function addPriceGroup(adminId, { name, price }) {
  const n = String(name || '').trim().slice(0, 60);
  const p = roundMoney(price);
  if (!n || !(p > 0)) return { error: 'Group name and positive price are required' };
  const info = db.prepare('INSERT INTO price_groups(admin_id,name,price,created) VALUES(?,?,?,?)').run(adminId, n, p, now());
  return { ok: true, group: db.prepare('SELECT * FROM price_groups WHERE id=?').get(info.lastInsertRowid) };
}
function deletePriceGroup(adminId, id) {
  db.prepare('UPDATE products SET price_group_id=0 WHERE admin_id=? AND price_group_id=?').run(adminId, id);
  return db.prepare('DELETE FROM price_groups WHERE id=? AND admin_id=?').run(id, adminId).changes > 0;
}

// ---------- captured firmware & cloud file links (MediaFire / Google Drive / etc.) ----------
function upsertFirmwareLink(adminId, item = {}) {
  const url = String(item.url || '').trim().slice(0, 1000);
  if (!adminId || !url) return null;
  const t = now();
  const provider = String(item.provider || 'Other').trim().slice(0, 40) || 'Other';
  const title = String(item.title || '').trim().slice(0, 160);
  const password = String(item.password || '').trim().slice(0, 100);
  const notes = String(item.notes || '').trim().slice(0, 260);
  const sourceChat = String(item.source_chat || '').trim().slice(0, 100);
  const senderPhone = normPhone(item.sender_phone) || String(item.sender_phone || '').replace(/[^\d]/g, '').slice(0, 20);
  const senderName = String(item.sender_name || '').trim().slice(0, 80);
  const isGroup = item.is_group ? 1 : 0;

  const ex = db.prepare('SELECT * FROM firmware_links WHERE admin_id=? AND url=?').get(adminId, url);
  if (ex) {
    const nextTitle = (title && (!ex.title || ex.title === `${ex.provider} File` || item.forceTitle)) ? title : ex.title;
    const nextPass = password || ex.password;
    const nextNotes = notes || ex.notes;
    const nextPhone = senderPhone || ex.sender_phone;
    const nextName = senderName || ex.sender_name;
    const nextSource = sourceChat || ex.source_chat;
    db.prepare(
      'UPDATE firmware_links SET provider=?, title=?, password=?, notes=?, source_chat=?, sender_phone=?, sender_name=?, is_group=?, updated=? WHERE id=?'
    ).run(provider, nextTitle, nextPass, nextNotes, nextSource, nextPhone, nextName, isGroup || ex.is_group, t, ex.id);
    return {
      link: db.prepare('SELECT * FROM firmware_links WHERE id=?').get(ex.id),
      inserted: false,
      updated: nextPass !== ex.password || nextTitle !== ex.title,
    };
  }
  const info = db.prepare(
    'INSERT INTO firmware_links(admin_id,url,provider,title,password,notes,source_chat,sender_phone,sender_name,is_group,created,updated) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'
  ).run(adminId, url, provider, title || `${provider} File`, password, notes, sourceChat, senderPhone, senderName, isGroup, t, t);
  return {
    link: db.prepare('SELECT * FROM firmware_links WHERE id=?').get(info.lastInsertRowid),
    inserted: true,
    updated: false,
  };
}

const bulkUpsertFirmwareLinks = db.transaction((adminId, items = []) => {
  let inserted = 0, updated = 0;
  const saved = [];
  for (const it of items) {
    const r = upsertFirmwareLink(adminId, it);
    if (!r) continue;
    if (r.inserted) inserted++;
    else if (r.updated) updated++;
    saved.push(r.link);
  }
  return { total: saved.length, inserted, updated, links: saved };
});

function listFirmwareLinks(adminId, { q = '', provider = '', limit = 500 } = {}) {
  const all = db.prepare('SELECT * FROM firmware_links WHERE admin_id=? ORDER BY updated DESC, id DESC LIMIT ?')
    .all(adminId, Math.max(1, Math.min(1000, Math.floor(+limit) || 500)));
  const counts = { All: all.length };
  for (const r of all) {
    counts[r.provider] = (counts[r.provider] || 0) + 1;
  }
  const pf = String(provider || '').trim().toLowerCase();
  const qf = String(q || '').trim().toLowerCase();
  const filtered = all.filter(r => {
    if (pf && pf !== 'all' && String(r.provider || '').toLowerCase() !== pf) return false;
    if (qf) {
      const hay = `${r.title} ${r.url} ${r.password} ${r.provider} ${r.sender_phone} ${r.sender_name} ${r.notes}`.toLowerCase();
      if (!hay.includes(qf)) return false;
    }
    return true;
  });
  return { links: filtered, counts, total: all.length };
}

function updateFirmwareLink(adminId, id, fields = {}) {
  const row = db.prepare('SELECT * FROM firmware_links WHERE id=? AND admin_id=?').get(id, adminId);
  if (!row) return null;
  const url = fields.url !== undefined ? String(fields.url).trim().slice(0, 1000) : row.url;
  if (!url) return null;
  const provider = fields.provider !== undefined ? String(fields.provider).trim().slice(0, 40) : row.provider;
  const title = fields.title !== undefined ? String(fields.title).trim().slice(0, 160) : row.title;
  const password = fields.password !== undefined ? String(fields.password).trim().slice(0, 100) : row.password;
  const notes = fields.notes !== undefined ? String(fields.notes).trim().slice(0, 260) : row.notes;
  db.prepare('UPDATE firmware_links SET url=?, provider=?, title=?, password=?, notes=?, updated=? WHERE id=? AND admin_id=?')
    .run(url, provider || 'Other', title || `${provider || 'Other'} File`, password, notes, now(), id, adminId);
  return db.prepare('SELECT * FROM firmware_links WHERE id=?').get(id);
}

function deleteFirmwareLink(adminId, id) {
  return db.prepare('DELETE FROM firmware_links WHERE id=? AND admin_id=?').run(id, adminId).changes > 0;
}

module.exports = {
  db, checkpointDb, sqliteDriver: db._driver || 'sqlite', now, HOUR, DAY, ttlMs, fmtDuration, hashPw, checkPw, rid,
  adminById, adminByUser, adminBySession, superAdmin, isActive, getAdminContact, gateway, setGateway,
  getSetting, setSetting, getPublicUrl, createAdmin, extendAdmin, ensureSuper,
  recordStat, logActivity, listActivity, getTrafficStats,
  product, stockCount, order, createOrder,
  normPhone, roundMoney, getCustomerAccount, ensureCustomerAccount, listCustomerAccounts,
  listWalletTxns, isResellerPhone, priceFor, adjustCustomerBalance, setCustomerAccountActive, deleteCustomerAccount, buyWithWalletTx,
  upsertFirmwareLink, bulkUpsertFirmwareLinks, listFirmwareLinks, updateFirmwareLink, deleteFirmwareLink,
  listPriceGroups, getPriceGroup, addPriceGroup, deletePriceGroup,
  recordSoldHistory, listSoldHistory, saveRollingBackup,
  getLearn, listLearn, listLearnBrands, searchLearn, upsertLearn, updateLearn, deleteLearn, bulkUpsertLearn,
  listLearnTools, seedDefaultLearnTools, addLearnTool, deleteLearnTool, listLearnToolSupport, saveLearnToolSupport, deleteLearnToolSupport, seedInternationalMobileCatalog,
  getAuth, setAuth, clearAuth, listAuthCreds, listAuthByType, writeAuthKeys,
};
