// SQLite database: admins (resellers), plans, products, stock (credentials), orders, WhatsApp auth.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const config = require('../config');

function openDb(dbPath) {
  try {
    const Database = require('better-sqlite3');
    const conn = new Database(dbPath);
    conn.pragma('journal_mode = WAL');
    return conn;
  } catch (err) {
    let DatabaseSync;
    try { ({ DatabaseSync } = require('node:sqlite')); } catch { throw err; }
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
        try { raw.exec(sp ? `ROLLBACK TO ${sp}` : 'ROLLBACK'); } catch {}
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
    compat.pragma('journal_mode = WAL');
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
  role TEXT DEFAULT 'admin', session_id TEXT UNIQUE, expires_at INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1, gateway TEXT DEFAULT '{}', created INTEGER);
CREATE TABLE IF NOT EXISTS plans(id INTEGER PRIMARY KEY, name TEXT, days INTEGER, price INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS sub_log(id INTEGER PRIMARY KEY, admin_id INTEGER, days INTEGER, note TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS products(
  id INTEGER PRIMARY KEY, admin_id INTEGER NOT NULL, name TEXT NOT NULL, description TEXT DEFAULT '',
  price INTEGER NOT NULL, days INTEGER DEFAULT 0, active INTEGER DEFAULT 1);
CREATE TABLE IF NOT EXISTS stock(
  id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL, username TEXT, password TEXT,
  status TEXT DEFAULT 'available', order_id TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS orders(
  id TEXT PRIMARY KEY, admin_id INTEGER NOT NULL, product_id INTEGER NOT NULL, chat_jid TEXT NOT NULL,
  amount INTEGER NOT NULL, provider TEXT, status TEXT DEFAULT 'pending', txn TEXT, gw_ref TEXT, note TEXT,
  stock_id INTEGER, sent INTEGER DEFAULT 0, created INTEGER, paid_at INTEGER, delivered_at INTEGER, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS wa_auth(
  session_id TEXT NOT NULL, key_id TEXT NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY(session_id, key_id));
CREATE INDEX IF NOT EXISTS idx_orders_admin ON orders(admin_id, created);
CREATE INDEX IF NOT EXISTS idx_stock_prod ON stock(product_id, status);
`);

const now = () => Date.now();
const DAY = 86400000;
const rid = n => crypto.randomBytes(n).toString('hex');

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
const writeAuthKeys = db.transaction((sid, data, replacer) => {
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
const adminById = id => q.adminById.get(id);
const adminByUser = u => q.adminByUser.get(u);
const adminBySession = s => q.adminBySession.get(s);
const isActive = a => !!a && !!a.active && (a.role === 'super' || a.expires_at > now());
const gateway = a => { try { return JSON.parse(a.gateway || '{}'); } catch { return {}; } };
const setGateway = (id, g) => db.prepare('UPDATE admins SET gateway=? WHERE id=?').run(JSON.stringify(g), id);

function createAdmin({ username, password, name, days = 0, role = 'admin' }) {
  const r = db.prepare('INSERT INTO admins(username,pass,name,role,session_id,expires_at,created) VALUES(?,?,?,?,?,?,?)')
    .run(username, hashPw(password), name || username, role, rid(8), days ? now() + days * DAY : 0, now());
  if (days) db.prepare('INSERT INTO sub_log(admin_id,days,note,created) VALUES(?,?,?,?)').run(r.lastInsertRowid, days, 'created', now());
  return adminById(r.lastInsertRowid);
}
// Extend from today, or from the current expiry if the subscription is still running.
function extendAdmin(id, days, note = '') {
  const a = adminById(id); if (!a) return null;
  const base = Math.max(now(), a.expires_at || 0);
  db.prepare('UPDATE admins SET expires_at=? WHERE id=?').run(base + days * DAY, id);
  db.prepare('INSERT INTO sub_log(admin_id,days,note,created) VALUES(?,?,?,?)').run(id, days, note, now());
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

const product = id => db.prepare('SELECT * FROM products WHERE id=?').get(id);
const stockCount = pid => db.prepare("SELECT COUNT(*) n FROM stock WHERE product_id=? AND status='available'").get(pid).n;
const order = id => db.prepare('SELECT * FROM orders WHERE id=?').get(id);
function createOrder(o) {
  const id = 'O' + rid(4).toUpperCase();
  db.prepare('INSERT INTO orders(id,admin_id,product_id,chat_jid,amount,provider,created) VALUES(?,?,?,?,?,?,?)')
    .run(id, o.admin_id, o.product_id, o.chat_jid, o.amount, o.provider, now());
  return order(id);
}

module.exports = { db, now, DAY, hashPw, checkPw, rid, adminById, adminByUser, adminBySession, isActive, gateway, setGateway,
  createAdmin, extendAdmin, ensureSuper, product, stockCount, order, createOrder,
  getAuth, setAuth, clearAuth, listAuthCreds, listAuthByType, writeAuthKeys };
