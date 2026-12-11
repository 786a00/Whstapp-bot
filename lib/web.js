// Web panel API: login, super-admin (rent panels), admin (products/stock/orders/gateway), payment callbacks.
const express = require('express'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const config = require('../config');
const pkg = require('../package.json');
const D = require('./db'); const { db, now, DAY } = D;
const sessions = require('./session');
const store = require('./store');
const { registry } = require('./commands');
const { publishRules } = require('./rules');
const jazz = require('./jazzcash');
const pay = require('./pay');

// ---------- login cookie ----------
const secretFile = path.join(config.DATA_DIR, 'secret.key');
const SECRET = config.APP_SECRET || (fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8').trim() : (() => { const s = D.rid(32); fs.writeFileSync(secretFile, s, { mode: 0o600 }); return s; })());
const mac = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
const makeToken = id => { const p = Buffer.from(JSON.stringify({ id, exp: now() + 60 * DAY })).toString('base64url'); return p + '.' + mac(p); };
function readToken(t) {
  const [p, m] = String(t || '').split('.');
  if (!p || !m || mac(p) !== m) return null;
  try { const d = JSON.parse(Buffer.from(p, 'base64url')); return d.exp > now() ? d.id : null; } catch { return null; }
}
const cookie = (req, n) => (req.headers.cookie || '').split(/;\s*/).map(x => x.split('=')).find(x => x[0] === n)?.[1];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fails = new Map();
const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => { console.error(e); res.status(500).json({ error: e.message }); });
const auth = (req, res, next) => {
  const a = D.adminById(readToken(cookie(req, 'sid')));
  if (!a) return res.status(401).json({ error: 'Please sign in' });
  req.admin = a; next();
};
const needSuper = (req, res, next) => req.admin.role === 'super' ? next() : res.status(403).json({ error: 'Super admin only' });
const needActive = (req, res, next) => D.isActive(req.admin) ? next() : res.status(402).json({ error: 'Your subscription has ended or the account is suspended. Please contact your provider.' });
const days = b => { const d = b.planId ? db.prepare('SELECT days FROM plans WHERE id=?').get(b.planId)?.days : Math.floor(+b.days); return d > 0 && d <= 3650 ? d : 0; };

function mount(app) {
  // CSRF guard: state-changing API calls must be JSON (browsers can't send that cross-site without CORS).
  app.use('/api', (req, res, next) => (req.method === 'GET' || req.is('json')) ? next() : res.status(415).json({ error: 'JSON required' }));

  app.post('/api/login', wrap((req, res) => {
    if (fails.size > 500) for (const [k, v] of fails) if (now() - v.t >= 600000) fails.delete(k);
    const ip = req.ip, f = fails.get(ip) || { n: 0, t: now() };
    if (f.n >= 8 && now() - f.t < 600000) return res.status(429).json({ error: 'Too many failed attempts. Try again in 10 minutes.' });
    const a = D.adminByUser(String(req.body.username || ''));
    if (!a || !D.checkPw(req.body.password || '', a.pass)) { fails.set(ip, { n: f.n + 1, t: now() }); return res.status(401).json({ error: 'Incorrect username or password' }); }
    fails.delete(ip);
    res.setHeader('Set-Cookie', `sid=${makeToken(a.id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 86400}${req.secure ? '; Secure' : ''}`);
    res.json({ ok: true });
  }));
  app.post('/api/signout', (req, res) => { res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); res.json({ ok: true }); });

  const view = a => {
    const wa = sessions.status(a.session_id);
    return { id: a.id, username: a.username, name: a.name, role: a.role, active: !!a.active, expires_at: a.expires_at,
      running: D.isActive(a), wa: { state: wa.state, number: wa.number, error: wa.error } };
  };
  app.get('/api/me', auth, (req, res) => res.json({ ...view(req.admin), publicUrl: config.PUBLIC_URL, version: pkg.version }));

  // ---------- WhatsApp connection (QR / pairing code) ----------
  app.post('/api/wa/connect', auth, needActive, wrap(async (req, res) => {
    const id = req.admin.session_id;
    let phone = req.body.phone ? String(req.body.phone).replace(/\D/g, '') : null;
    if (phone && phone.length < 8) return res.status(400).json({ error: 'Enter the number with country code (e.g. 923001234567)' });
    const ex = sessions.get(id);
    if (ex && ex.state === 'connected') return res.json({ ok: true });
    if (!ex && sessions.count() >= config.MAX_SESSIONS) return res.status(503).json({ error: 'Server full' });
    if (!phone && (ex?.registered || sessions.hasCreds(id))) {
      await sessions.start(id, null, 0, true);
      return res.json({ ok: true });
    }
    if (ex) await sessions.logout(id);
    await sessions.start(id, phone);
    res.json({ ok: true });
  }));
  app.get('/api/wa/status', auth, (req, res) => res.json(sessions.status(req.admin.session_id)));
  app.post('/api/wa/logout', auth, wrap(async (req, res) => { await sessions.logout(req.admin.session_id); res.json({ ok: true }); }));

  // ---------- products & stock ----------
  const own = (req, id) => { const p = D.product(id); return p && p.admin_id === req.admin.id ? p : null; };
  app.get('/api/products', auth, (req, res) => res.json(db.prepare('SELECT * FROM products WHERE admin_id=? AND active=1 ORDER BY id').all(req.admin.id)
    .map(p => ({ ...p, stock: D.stockCount(p.id), sold: db.prepare("SELECT COUNT(*) n FROM stock WHERE product_id=? AND status='sold'").get(p.id).n }))));
  app.post('/api/products', auth, needActive, (req, res) => {
    const { name, description, price, days: d } = req.body;
    if (!name || !(+price > 0)) return res.status(400).json({ error: 'Name and price are required' });
    const r = db.prepare('INSERT INTO products(admin_id,name,description,price,days) VALUES(?,?,?,?,?)').run(req.admin.id, String(name).slice(0, 80), String(description || '').slice(0, 300), Math.round(+price), Math.max(0, Math.floor(+d) || 0));
    res.json({ id: r.lastInsertRowid });
  });
  app.delete('/api/products/:id', auth, (req, res) => {
    if (!own(req, req.params.id)) return res.status(404).json({ error: 'Not found' });
    db.prepare('UPDATE products SET active=0 WHERE id=?').run(req.params.id); res.json({ ok: true });
  });
  app.post('/api/products/:id/stock', auth, needActive, (req, res) => {
    if (!own(req, req.params.id)) return res.status(404).json({ error: 'Not found' });
    const ins = db.prepare('INSERT INTO stock(product_id,username,password,created) VALUES(?,?,?,?)');
    let n = 0;
    db.transaction(() => { for (const line of String(req.body.text || '').split('\n')) {
      const i = line.indexOf(':'); if (i < 1 || i === line.length - 1) continue;
      ins.run(req.params.id, line.slice(0, i).trim(), line.slice(i + 1).trim(), now()); n++; } })();
    res.json({ added: n });
  });

  // ---------- orders ----------
  app.get('/api/orders', auth, (req, res) => res.json(db.prepare(
    `SELECT o.*, p.name product, s.username cred FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN stock s ON s.id=o.stock_id WHERE o.admin_id=? ORDER BY o.created DESC LIMIT 200`).all(req.admin.id)
    .map(o => ({ ...o, customer: o.chat_jid.split('@')[0] }))));
  app.post('/api/orders/:id/approve', auth, needActive, wrap(async (req, res) => {
    const o = D.order(req.params.id);
    if (!o || o.admin_id !== req.admin.id) return res.status(404).json({ error: 'Not found' });
    const r = await pay.deliver(o.id);
    res.json({ result: r.err || (r.already ? 'already delivered' : r.nostock ? 'out of stock' : 'delivered') });
  }));
  app.post('/api/orders/:id/reject', auth, needActive, wrap(async (req, res) => {
    const o = D.order(req.params.id);
    if (!o || o.admin_id !== req.admin.id || o.status === 'delivered') return res.status(400).json({ error: 'This order cannot be rejected' });
    db.prepare("UPDATE orders SET status='rejected' WHERE id=?").run(o.id);
    await pay.send(req.admin, o.chat_jid, `❌ Order ${o.id} reject ho gaya. Masla ho to owner se rabta karein.`);
    res.json({ ok: true });
  }));

  // ---------- dashboard numbers ----------
  app.get('/api/stats', auth, (req, res) => {
    const id = req.admin.id, g = (sql, ...a) => db.prepare(sql).get(...a).n;
    const out = {
      revenue: g("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE admin_id=? AND status='delivered'", id),
      revenue30: g("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE admin_id=? AND status='delivered' AND delivered_at>?", id, now() - 30 * DAY),
      orders: g('SELECT COUNT(*) n FROM orders WHERE admin_id=?', id),
      needs: g("SELECT COUNT(*) n FROM orders WHERE admin_id=? AND status IN ('review','paid')", id),
      products: g('SELECT COUNT(*) n FROM products WHERE admin_id=? AND active=1', id),
      stock: g("SELECT COUNT(*) n FROM stock WHERE status='available' AND product_id IN (SELECT id FROM products WHERE admin_id=? AND active=1)", id),
    };
    if (req.admin.role === 'super') out.platform = {
      admins: g("SELECT COUNT(*) n FROM admins WHERE role!='super'"),
      running: g("SELECT COUNT(*) n FROM admins WHERE role!='super' AND active=1 AND expires_at>?", now()),
      expiring: g("SELECT COUNT(*) n FROM admins WHERE role!='super' AND active=1 AND expires_at>? AND expires_at<=?", now(), now() + 7 * DAY),
      revenue: g("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE status='delivered'"),
    };
    res.json(out);
  });

  // ---------- payment gateway settings ----------
  app.get('/api/gateway', auth, (req, res) => {
    const g = D.gateway(req.admin), j = g.jazzcash || {};
    res.json({ jazzcash: { enabled: !!j.enabled, mode: j.mode || 'sandbox', merchantId: j.merchantId || '', hasPassword: !!j.password, hasSalt: !!j.salt }, manual: g.manual || '',
      returnUrl: config.PUBLIC_URL ? config.PUBLIC_URL + '/pay/return/jazzcash' : '', ipnUrl: config.PUBLIC_URL ? config.PUBLIC_URL + '/pay/ipn/jazzcash' : '' });
  });
  app.post('/api/gateway', auth, needActive, (req, res) => {
    const g = D.gateway(req.admin), b = req.body, j = g.jazzcash || {};
    g.jazzcash = { enabled: !!b.jazzcash?.enabled, mode: b.jazzcash?.mode === 'live' ? 'live' : 'sandbox',
      merchantId: String(b.jazzcash?.merchantId || '').trim(), password: b.jazzcash?.password || j.password || '', salt: b.jazzcash?.salt || j.salt || '' };
    g.manual = String(b.manual || '').slice(0, 500);
    D.setGateway(req.admin.id, g); res.json({ ok: true });
  });

  // ---------- bot commands, reaction & group auto-guard settings ----------
  const CORE_CMDS = new Set(['menu', 'cmd', 'setreact']);
  app.get('/api/bot/settings', auth, (req, res) => {
    const st = store.load(req.admin.session_id);
    res.json({
      prefix: st.prefix,
      mode: st.mode,
      react: st.react === undefined ? '✅' : st.react,
      menuStyle: st.menuStyle || 'app',
      disabled: st.disabled || [],
      guard: st.guard,
      badWords: st.badWords,
      mention: st.mention,
      rules: st.rules,
      commands: registry.map(c => ({
        name: c.name, alias: c.alias, category: c.category, desc: c.desc,
        owner: !!c.owner, group: !!c.group, admin: !!c.admin, botAdmin: !!c.botAdmin,
        core: CORE_CMDS.has(c.name),
      })),
    });
  });
  app.post('/api/bot/settings', auth, needActive, (req, res) => {
    const st = store.load(req.admin.session_id);
    const b = req.body || {};
    if (typeof b.prefix === 'string') {
      const p = b.prefix.trim();
      if (!p || p.length > 3) return res.status(400).json({ error: 'Prefix must be 1-3 characters' });
      st.prefix = p;
    }
    if (b.mode !== undefined) st.mode = b.mode === 'private' ? 'private' : 'public';
    if (typeof b.react === 'string') {
      const r = b.react.trim();
      st.react = !r || r.toLowerCase() === 'off' ? 'off' : r.slice(0, 8);
    }
    if (['app', 'full', 'native'].includes(b.menuStyle)) st.menuStyle = b.menuStyle;
    if (Array.isArray(b.disabled)) {
      const valid = new Set(registry.map(c => c.name));
      st.disabled = b.disabled.filter(n => valid.has(n) && !CORE_CMDS.has(n));
    }
    if (b.guard && typeof b.guard === 'object') {
      st.guard ||= { enabled: true, links: true, keywords: [...store.DEFAULT_GUARD_KEYWORDS], exempt: {} };
      if (b.guard.enabled !== undefined) st.guard.enabled = !!b.guard.enabled;
      if (b.guard.links !== undefined) st.guard.links = !!b.guard.links;
      if (Array.isArray(b.guard.keywords)) {
        st.guard.keywords = [...new Set(b.guard.keywords.map(k => String(k || '').trim().toLowerCase()).filter(Boolean))].slice(0, 50);
      }
    }
    if (b.badWords && typeof b.badWords === 'object') {
      st.badWords ||= { enabled: true, muteMinutes: 0, words: [...store.DEFAULT_BAD_WORDS] };
      if (b.badWords.enabled !== undefined) st.badWords.enabled = !!b.badWords.enabled;
      if (b.badWords.muteMinutes !== undefined) st.badWords.muteMinutes = Math.max(0, Math.min(43200, Math.floor(+b.badWords.muteMinutes) || 0));
      if (Array.isArray(b.badWords.words)) {
        st.badWords.words = [...new Set(b.badWords.words.map(k => String(k || '').trim().toLowerCase()).filter(Boolean))].slice(0, 200);
      }
    }
    if (b.mention && typeof b.mention === 'object') {
      st.mention ||= {};
      if (b.mention.enabled !== undefined) st.mention.enabled = !!b.mention.enabled;
      if (b.mention.number !== undefined) st.mention.number = String(b.mention.number || '').replace(/\D/g, '').slice(0, 20);
      if (['all', 'media', 'keywords'].includes(b.mention.mode)) st.mention.mode = b.mention.mode;
      if (b.mention.cooldownSec !== undefined) st.mention.cooldownSec = Math.max(0, Math.min(3600, Math.floor(+b.mention.cooldownSec) || 0));
      if (b.mention.text !== undefined) st.mention.text = String(b.mention.text || '').trim().slice(0, 120);
      if (Array.isArray(b.mention.keywords)) {
        st.mention.keywords = [...new Set(b.mention.keywords.map(k => String(k || '').trim().toLowerCase()).filter(Boolean))].slice(0, 50);
      }
    }
    if (b.rules && typeof b.rules === 'object') {
      st.rules ||= { text: store.DEFAULT_RULES_TEXT, channelJid: '', notifyOnGuard: true };
      if (b.rules.text !== undefined) st.rules.text = String(b.rules.text || '').trim().slice(0, 1500) || store.DEFAULT_RULES_TEXT;
      if (b.rules.channelJid !== undefined) st.rules.channelJid = String(b.rules.channelJid || '').trim().slice(0, 150);
      if (b.rules.notifyOnGuard !== undefined) st.rules.notifyOnGuard = !!b.rules.notifyOnGuard;
    }
    store.save(req.admin.session_id);
    res.json({ ok: true });
  });
  app.post('/api/bot/post-rule', auth, needActive, wrap(async (req, res) => {
    const s = sessions.get(req.admin.session_id);
    if (!s || s.state !== 'connected') return res.status(400).json({ error: 'Connect WhatsApp first' });
    const st = store.load(req.admin.session_id);
    const { target, channelLinkOrJid, updateText, includeRule = true, tagAll = false } = req.body || {};
    const result = await publishRules({
      sock: s.sock, rules: st.rules, target: target === 'channel' ? 'channel' : 'all_groups',
      channelInput: channelLinkOrJid, updateText, includeRule: includeRule !== false, tagAll: !!tagAll,
    });
    if (target === 'channel' && result.targetJid) {
      st.rules.channelJid = result.targetJid;
      store.save(req.admin.session_id);
    }
    res.json({ ok: true, ...result });
  }));

  // ---------- super admin: rent the panel to admins ----------
  const S = [auth, needSuper];
  app.get('/api/super/admins', S, (req, res) => res.json(db.prepare("SELECT * FROM admins WHERE role!='super' ORDER BY id DESC").all().map(a => ({
    ...view(a), revenue: db.prepare("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE admin_id=? AND status='delivered'").get(a.id).n,
    orders: db.prepare('SELECT COUNT(*) n FROM orders WHERE admin_id=?').get(a.id).n }))));
  app.post('/api/super/admins', S, wrap((req, res) => {
    const { username, password, name } = req.body, d = days(req.body);
    if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username || '') || String(password || '').length < 6) return res.status(400).json({ error: 'Username must be 3-30 letters/numbers and the password at least 6 characters' });
    if (!d) return res.status(400).json({ error: 'Choose a plan or enter custom days' });
    if (D.adminByUser(username)) return res.status(409).json({ error: 'That username is already taken' });
    res.json({ id: D.createAdmin({ username, password, name, days: d }).id });
  }));
  app.post('/api/super/admins/:id/extend', S, (req, res) => {
    const a = D.adminById(req.params.id), d = days(req.body);
    if (!a || a.role === 'super' || !d) return res.status(400).json({ error: 'Choose a valid plan or number of days' });
    res.json({ expires_at: D.extendAdmin(a.id, d, req.body.planId ? 'plan' : 'custom').expires_at });
  });
  app.post('/api/super/admins/:id/set', S, (req, res) => {
    const a = D.adminById(req.params.id);
    if (!a || a.role === 'super') return res.status(404).json({ error: 'Not found' });
    if (req.body.active !== undefined) db.prepare('UPDATE admins SET active=? WHERE id=?').run(req.body.active ? 1 : 0, a.id);
    if (req.body.password) { if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' }); db.prepare('UPDATE admins SET pass=? WHERE id=?').run(D.hashPw(req.body.password), a.id); }
    res.json({ ok: true });
  });
  app.delete('/api/super/admins/:id', S, wrap(async (req, res) => {
    const a = D.adminById(req.params.id);
    if (!a || a.role === 'super') return res.status(404).json({ error: 'Not found' });
    await sessions.logout(a.session_id, true);
    db.transaction(() => {
      db.prepare('DELETE FROM stock WHERE product_id IN (SELECT id FROM products WHERE admin_id=?)').run(a.id);
      for (const t of ['orders', 'products', 'sub_log']) db.prepare(`DELETE FROM ${t} WHERE admin_id=?`).run(a.id);
      db.prepare('DELETE FROM admins WHERE id=?').run(a.id);
    })();
    res.json({ ok: true });
  }));
  app.get('/api/super/plans', auth, (req, res) => res.json(db.prepare('SELECT * FROM plans ORDER BY days').all()));
  app.post('/api/super/plans', S, (req, res) => {
    const d = Math.floor(+req.body.days);
    if (!req.body.name || !(d > 0 && d <= 3650)) return res.status(400).json({ error: 'Enter a name and days (1-3650)' });
    db.prepare('INSERT INTO plans(name,days,price) VALUES(?,?,?)').run(String(req.body.name).slice(0, 40), d, Math.max(0, Math.round(+req.body.price) || 0));
    res.json({ ok: true });
  });
  app.delete('/api/super/plans/:id', S, (req, res) => { db.prepare('DELETE FROM plans WHERE id=?').run(req.params.id); res.json({ ok: true }); });

  // ---------- customer payment pages / JazzCash callbacks ----------
  const page = (title, body) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font-family:system-ui;max-width:420px;margin:15vh auto;padding:16px;text-align:center">${body}`;
  app.get('/pay/:id', wrap((req, res) => {
    const o = D.order(req.params.id);
    if (!o) return res.status(404).send(page('Not found', '<h2>Order not found</h2>'));
    if (o.status === 'delivered') return res.send(page('Paid', '<h2>✅ This order is already paid</h2><p>Check your WhatsApp for the details.</p>'));
    if (!['pending', 'failed'].includes(o.status) || o.provider !== 'jazzcash') return res.send(page('Closed', '<h2>This payment link is no longer active</h2>'));
    const admin = D.adminById(o.admin_id), j = D.gateway(admin).jazzcash;
    if (!D.isActive(admin) || !j?.enabled || !j.merchantId || !j.password || !j.salt || !config.PUBLIC_URL) return res.send(page('Unavailable', '<h2>Online payment is not available right now</h2>'));
    const txnRef = 'T' + jazz.checkout(j, { billRef: o.id, txnRef: 'x', amountPkr: 1, returnUrl: 'x' }).fields.pp_TxnDateTime + D.rid(2).toUpperCase();
    db.prepare("UPDATE orders SET gw_ref=?, status='pending' WHERE id=?").run(txnRef, o.id);
    const f = jazz.checkout(j, { billRef: o.id, txnRef, amountPkr: o.amount, description: D.product(o.product_id).name, returnUrl: config.PUBLIC_URL + '/pay/return/jazzcash' });
    res.send(page('Redirecting', `<h3>Redirecting to JazzCash…</h3><form id=f method=post action="${esc(f.action)}">${Object.entries(f.fields).map(([k, v]) => `<input type=hidden name="${esc(k)}" value="${esc(v)}">`).join('')}<noscript><button>Pay Now</button></noscript></form><script>document.getElementById('f').submit()</script>`));
  }));

  async function jazzCallback(req, res, ipn) {
    const d = req.body || {}, o = D.order(String(d.pp_BillReference || ''));
    const reply = (code, title, msg) => ipn ? res.status(code).send(code === 200 ? 'OK' : 'ERR') : res.status(code).send(page(title, `<h2>${title}</h2><p>${esc(msg)}</p>`));
    if (!o || o.provider !== 'jazzcash') return reply(404, 'Order not found', '');
    const j = D.gateway(D.adminById(o.admin_id)).jazzcash;
    if (!j?.salt || !jazz.verify(d, j.salt)) { console.warn('JazzCash: bad signature for', o.id); return reply(400, '❌ Invalid response', 'The payment signature could not be verified.'); }
    if (d.pp_TxnRefNo !== o.gw_ref || String(d.pp_Amount) !== String(o.amount * 100)) { console.warn('JazzCash: mismatch for', o.id); return reply(400, '❌ Mismatch', 'Payment details do not match.'); }
    if (d.pp_ResponseCode === '000') {
      await pay.deliver(o.id);
      db.prepare('UPDATE orders SET txn=COALESCE(txn,?) WHERE id=?').run(String(d.pp_RetreivalReferenceNo || d.pp_TxnRefNo), o.id);
      return reply(200, '✅ Payment successful', 'Your account details have been sent to you on WhatsApp.');
    }
    if (o.status === 'pending') db.prepare("UPDATE orders SET status='failed', note=? WHERE id=?").run(String(d.pp_ResponseMessage || d.pp_ResponseCode).slice(0, 120), o.id);
    return reply(ipn ? 200 : 200, '❌ Payment failed', d.pp_ResponseMessage || 'Please try again.');
  }
  app.post('/pay/return/jazzcash', wrap((req, res) => jazzCallback(req, res, false)));
  app.post('/pay/ipn/jazzcash', wrap((req, res) => jazzCallback(req, res, true)));
}
module.exports = { mount };
