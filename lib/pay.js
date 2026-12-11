// Payment completion: assign one credential from stock to a paid order and send it on WhatsApp.
const { db, now, DAY, order, product, adminById, logActivity } = require('./db');
const sessions = require('./session');

const tx = db.transaction(id => {
  const o = order(id);
  if (!o) return { err: 'Order nahi mila' };
  if (o.status === 'delivered') return { already: true, o };
  if (['rejected', 'cancelled'].includes(o.status)) return { err: 'Order ' + o.status + ' hai' };
  const p = product(o.product_id);
  const s = db.prepare("SELECT * FROM stock WHERE product_id=? AND status='available' ORDER BY id LIMIT 1").get(o.product_id);
  if (!s) { db.prepare("UPDATE orders SET status='paid', paid_at=COALESCE(paid_at,?) WHERE id=?").run(now(), id); return { nostock: true, o, p }; }
  const t = now();
  db.prepare("UPDATE stock SET status='sold', order_id=? WHERE id=?").run(id, s.id);
  db.prepare("UPDATE orders SET status='delivered', paid_at=COALESCE(paid_at,?), delivered_at=?, stock_id=?, expires_at=? WHERE id=?")
    .run(t, t, s.id, p.days ? t + p.days * DAY : null, id);
  return { o: order(id), p, s };
});

async function send(admin, jid, text) {
  const s = sessions.get(admin.session_id);
  if (!s || s.state !== 'connected') return false;
  try { await s.sock.sendMessage(jid, { text }); return true; } catch { return false; }
}
const credText = (o, p, s) =>
  `✅ *Payment verify ho gayi!*\nOrder: ${o.id}\nProduct: ${p.name}\n\n👤 Username: ${s.username}\n🔑 Password: ${s.password}` +
  (p.days ? `\n\n⏳ Validity: ${p.days} din` : '') + '\n\nShukriya! 🙏';

// Call once payment is confirmed (gateway callback or admin approval). Safe to call twice.
async function deliver(id) {
  const r = tx(id);
  if (r.err || r.already) return r;
  const admin = adminById(r.o.admin_id);
  if (r.nostock) {
    await send(admin, r.o.chat_jid, `✅ Payment mil gayi (Order ${r.o.id}) lekin abhi stock khatam hai. Owner jald aap ko account bhej dega.`);
    const me = sessions.get(admin.session_id)?.sock?.user?.id;
    if (me) await send(admin, me.split(':')[0].split('@')[0] + '@s.whatsapp.net', `⚠️ Order ${r.o.id} paid hai par "${r.p.name}" ka stock khatam. Stock add karein, phir ${'.approve ' + r.o.id}.`);
    return r;
  }
  if (await send(admin, r.o.chat_jid, credText(r.o, r.p, r.s))) db.prepare('UPDATE orders SET sent=1 WHERE id=?').run(r.o.id);
  logActivity({
    adminId: r.o.admin_id, type: 'order', title: `Order ${r.o.id} Delivered`,
    detail: `${r.p?.name || 'Tool'} · Rs ${r.o.amount} · +${String(r.o.chat_jid || '').split('@')[0]}`,
    actor: String(r.o.chat_jid || '').split('@')[0],
  });
  return r;
}
// Re-send credentials that could not be sent (e.g. WhatsApp was reconnecting).
async function retryUnsent() {
  for (const o of db.prepare("SELECT * FROM orders WHERE status='delivered' AND sent=0 AND delivered_at>?").all(now() - 3 * DAY)) {
    const s = db.prepare('SELECT * FROM stock WHERE id=?').get(o.stock_id);
    if (await send(adminById(o.admin_id), o.chat_jid, credText(o, product(o.product_id), s))) db.prepare('UPDATE orders SET sent=1 WHERE id=?').run(o.id);
  }
}
setInterval(() => retryUnsent().catch(() => {}), 60000).unref();
module.exports = { deliver, send, credText };
