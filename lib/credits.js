// Shared supplier API: the super admin lets chosen users order with prepaid credit.
// Amounts are stored in hundredths so money never drifts through floating point.
const D = require('./db');
const store = require('./store');
const supplier = require('./supplier');
const db = D.db;

db.exec(`
CREATE TABLE IF NOT EXISTS svc_access(admin_id INTEGER PRIMARY KEY, shared INTEGER DEFAULT 0, balance INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS svc_orders(id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER, service_id TEXT, service_name TEXT,
  serial TEXT, cost INTEGER, shared INTEGER, reference TEXT DEFAULT '', status TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS svc_ledger(id INTEGER PRIMARY KEY AUTOINCREMENT, admin_id INTEGER, delta INTEGER, note TEXT, created INTEGER);
CREATE TABLE IF NOT EXISTS svc_replies(order_id INTEGER PRIMARY KEY, reply TEXT);
CREATE TRIGGER IF NOT EXISTS svc_cleanup AFTER DELETE ON admins BEGIN
  DELETE FROM svc_access WHERE admin_id=OLD.id;
  DELETE FROM svc_orders WHERE admin_id=OLD.id;
  DELETE FROM svc_ledger WHERE admin_id=OLD.id;
END;`);

for (const col of ["customer_phone TEXT DEFAULT ''", 'retail REAL DEFAULT 0']) {
  try { db.exec(`ALTER TABLE svc_orders ADD COLUMN ${col}`); } catch (e) { if (!/duplicate column/i.test(e.message)) throw e; }
}

// Price for one customer number, in wallet currency. A service not allowed for that number is not sold to it.
const retailOf = (admin, serviceId, phone) => {
  const v = Number(store.load(admin.session_id).clientServices?.[phone]?.[serviceId]);
  return v > 0 ? Math.round(v * 100) / 100 : 0;
};

function chargeWallet(adminId, phone, amount, note) {
  const r = D.adjustCustomerBalance({ adminId, phone, amount, mode: 'deduct', note, actor: 'service' });
  if (r.error) throw Object.assign(new Error(r.insufficient ? `Not enough balance. Need ${money(cents(amount))}, you have ${money(cents(r.account.balance))}` : r.error), { rejected: true, safe: true });
}

function refundWallet(adminId, phone, amount, note) {
  const r = D.adjustCustomerBalance({ adminId, phone, amount, mode: 'add', note, actor: 'service' });
  if (r.error) return console.error('[credits] wallet refund failed:', phone, amount, r.error);
  // A refund is not a new top-up.
  db.prepare('UPDATE customer_accounts SET total_added=total_added-? WHERE id=?').run(amount, r.account.id);
}

// A free offer for this number: either for everyone ('*') or for that number only.
const freeRule = (admin, serviceId, phone) => (store.load(admin.session_id).freeServices || [])
  .find(r => r.serviceId === serviceId && (r.phone === '*' || r.phone === phone) && r.until > Date.now());

const usedFreeToday = (adminId, serviceId, phone) => db.prepare(`SELECT COUNT(*) n FROM svc_orders
  WHERE admin_id=? AND service_id=? AND customer_phone=? AND retail=0 AND status!='refunded' AND created>?`)
  .get(adminId, serviceId, phone, Date.now() - 86400000).n;

const saveReply = (id, text) => db.prepare('INSERT OR REPLACE INTO svc_replies(order_id,reply) VALUES(?,?)').run(id, String(text || '').slice(0, 800));
const recent = adminId => db.prepare(`SELECT o.service_name, o.serial, o.reference, o.status, o.created, r.reply FROM svc_orders o
  LEFT JOIN svc_replies r ON r.order_id=o.id WHERE o.admin_id=? ORDER BY o.id DESC LIMIT 10`).all(adminId);
const cents = v => Math.round((Number(v) || 0) * 100);
const money = c => (c / 100).toFixed(2);
const access = id => db.prepare('SELECT shared, balance FROM svc_access WHERE admin_id=?').get(id) || { shared: 0, balance: 0 };
const ensure = id => db.prepare('INSERT OR IGNORE INTO svc_access(admin_id) VALUES(?)').run(id);
const ledger = (id, delta, note) => db.prepare('INSERT INTO svc_ledger(admin_id,delta,note,created) VALUES(?,?,?,?)').run(id, delta, note, Date.now());

function superConfig() {
  const a = db.prepare("SELECT session_id FROM admins WHERE role='super' ORDER BY id LIMIT 1").get();
  return a ? store.load(a.session_id).supplier : null;
}

// Which API this user orders through: their own if set up, otherwise the shared one if allowed.
function source(admin) {
  const own = store.load(admin.session_id).supplier;
  if (own?.key && own.allowed?.length) return { cfg: own, shared: false };
  if (admin.role !== 'super' && access(admin.id).shared) {
    const cfg = superConfig();
    if (cfg?.key) return { cfg, shared: true };
  }
  return null;
}

const priceOf = s => cents(s.price ?? s.credit);

function setShared(id, on) {
  ensure(id);
  db.prepare('UPDATE svc_access SET shared=? WHERE admin_id=?').run(on ? 1 : 0, id);
}

function adjust(id, amount, note = 'Admin adjustment') {
  const delta = cents(amount);
  if (!delta || Math.abs(delta) > 1e9) throw new Error('Enter a valid credit amount');
  ensure(id);
  const r = db.prepare('UPDATE svc_access SET balance=balance+? WHERE admin_id=? AND balance+?>=0').run(delta, id, delta);
  if (!r.changes) throw new Error('Balance cannot go below zero');
  ledger(id, delta, note);
  return access(id).balance;
}

function refund(order, note) {
  // The status condition guarantees an order is refunded only once.
  const r = db.prepare("UPDATE svc_orders SET status='refunded' WHERE id=? AND status IN ('pending','placed')").run(order.id);
  if (!r.changes) return;
  if (order.retail > 0 && order.customer_phone) refundWallet(order.admin_id, order.customer_phone, order.retail, note);
  if (!order.cost) return;
  ensure(order.admin_id);
  db.prepare('UPDATE svc_access SET balance=balance+? WHERE admin_id=?').run(order.cost, order.admin_id);
  ledger(order.admin_id, order.cost, note);
}

async function order(admin, serviceId, serial, customerPhone = '') {
  const src = source(admin);
  const service = src?.cfg.allowed.find(s => s.id === serviceId);
  if (!service) throw Object.assign(new Error('This service is no longer allowed'), { rejected: true });
  const dup = db.prepare("SELECT 1 FROM svc_orders WHERE admin_id=? AND service_id=? AND serial=? AND created>? AND status!='refunded'")
    .get(admin.id, serviceId, serial, Date.now() - 600000);
  if (dup) throw Object.assign(new Error('This serial was already sent for this service in the last 10 minutes'), { rejected: true });

  const cost = src.shared ? priceOf(service) : 0;
  const free = customerPhone ? freeRule(admin, serviceId, customerPhone) : null;
  const retail = customerPhone && !free ? retailOf(admin, serviceId, customerPhone) : 0;
  if (free?.limit && usedFreeToday(admin.id, serviceId, customerPhone) >= free.limit) {
    throw Object.assign(new Error(`Free limit reached (${free.limit} per 24 hours). Try again later.`), { rejected: true, safe: true });
  }
  if (customerPhone && !free) {
    if (!retail) throw Object.assign(new Error('This service is not available'), { rejected: true, safe: true });
    chargeWallet(admin.id, customerPhone, retail, `Service: ${service.name}`);
  }
  if (cost) {
    const paid = db.prepare('UPDATE svc_access SET balance=balance-? WHERE admin_id=? AND balance>=?').run(cost, admin.id, cost);
    if (!paid.changes && retail) refundWallet(admin.id, customerPhone, retail, 'Service unavailable');
    if (!paid.changes) throw Object.assign(new Error(`Not enough credit. Need ${money(cost)}, balance ${money(access(admin.id).balance)}`), { rejected: true });
    ledger(admin.id, -cost, `Order ${service.name} ${serial}`);
  }
  const id = Number(db.prepare("INSERT INTO svc_orders(admin_id,service_id,service_name,serial,cost,shared,customer_phone,retail,status,created) VALUES(?,?,?,?,?,?,?,?,'pending',?)")
    .run(admin.id, serviceId, service.name, serial, cost, src.shared ? 1 : 0, customerPhone, retail, Date.now()).lastInsertRowid);
  const row = { id, admin_id: admin.id, cost, retail, customer_phone: customerPhone };
  try {
    const r = await supplier.placeOrder(src.cfg, serviceId, serial);
    db.prepare("UPDATE svc_orders SET status='placed', reference=? WHERE id=?").run(r.reference, id);
    saveReply(id, r.raw);
    // Ask the supplier for the order back, so the user sees its real state.
    let state = null;
    try { state = (await supplier.orderStatus(src.cfg, r.reference)).STATUS; } catch (e) { console.error('[credits] verify:', e.message); }
    if (String(state) === '3') refund(row, 'Supplier rejected the order');
    return { ...r, state, cost, shared: src.shared };
  } catch (e) {
    saveReply(id, e.raw || e.message);
    if (e.rejected) refund(row, 'Supplier rejected the order');
    else db.prepare("UPDATE svc_orders SET status='unknown' WHERE id=?").run(id);
    throw e;
  }
}

// Users can only look up their own orders; refunds a rejected shared order.
async function status(admin, reference, customerPhone = '') {
  // A customer only sees orders placed from their own number.
  const o = db.prepare("SELECT * FROM svc_orders WHERE admin_id=? AND reference=? AND (?='' OR customer_phone=?) ORDER BY id DESC")
    .get(admin.id, reference, customerPhone, customerPhone);
  if (!o) throw new Error('No order of yours has this reference');
  const cfg = o.shared ? superConfig() : store.load(admin.session_id).supplier;
  const r = await supplier.orderStatus(cfg, reference);
  if (String(r.STATUS) === '3') refund(o, `Order ${reference} rejected`);
  if (String(r.STATUS) === '4') db.prepare("UPDATE svc_orders SET status='success' WHERE id=?").run(o.id);
  return r;
}

// Refund rejected shared orders even if nobody asks for their status.
async function sweep() {
  const rows = db.prepare("SELECT o.*, a.session_id, a.role FROM svc_orders o JOIN admins a ON a.id=o.admin_id WHERE o.status='placed' AND (o.cost>0 OR o.retail>0) AND o.reference!='' AND o.created>? LIMIT 50")
    .all(Date.now() - 14 * 86400000);
  for (const o of rows) await status({ id: o.admin_id, session_id: o.session_id, role: o.role }, o.reference).catch(e => console.error('[credits] status:', e.message));
}
setInterval(() => sweep().catch(e => console.error('[credits]', e.message)), 600000).unref();

const users = () => db.prepare(`SELECT a.id, a.username, a.role, COALESCE(s.shared,0) shared, COALESCE(s.balance,0) balance
  FROM admins a LEFT JOIN svc_access s ON s.admin_id=a.id WHERE a.role!='super' ORDER BY a.username`).all();

module.exports = { freeRule, retailOf, recent, source, order, status, sweep, adjust, setShared, access, users, priceOf, money };
