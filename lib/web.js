// Web panel API: public signup, login, user/reseller panel, super-admin monitor & history, products, orders, payments.
const mentions = require('./mentions');
const post = require('./post');
const chatlog = require('./chatlog');
const express = require('express'), crypto = require('crypto'), fs = require('fs'), path = require('path');
const config = require('../config');
const pkg = require('../package.json');
const D = require('./db'); const { db, now, DAY } = D;
const sessions = require('./session');
const supplier = require('./supplier');
const credits = require('./credits');
const store = require('./store');
const { registry } = require('./commands');
const { publishRules } = require('./rules');
const jazz = require('./jazzcash');
const binance = require('./binance');
const pay = require('./pay');
const { detectProvider, extractFirmwareLinksFromText } = require('./links');

// ---------- login cookie ----------
const secretFile = path.join(config.DATA_DIR, 'secret.key');
const SECRET = config.APP_SECRET || (fs.existsSync(secretFile) ? fs.readFileSync(secretFile, 'utf8').trim() : (() => { const s = D.rid(32); fs.writeFileSync(secretFile, s, { mode: 0o600 }); return s; })());
const mac = s => crypto.createHmac('sha256', SECRET).update(s).digest('base64url');
// The stamp ties a login to one exact account and password. Account numbers can be reused after a
// delete or a data reset, so the number alone must never be enough.
const stamp = a => mac(`account:${a.id}:${a.username}:${a.created}:${a.pass}`).slice(0, 22);
const makeToken = id => { const a = D.adminById(id); const p = Buffer.from(JSON.stringify({ id, v: stamp(a), exp: now() + 60 * DAY })).toString('base64url'); return p + '.' + mac(p); };
function readToken(t) {
  const [p, m] = String(t || '').split('.');
  if (!p || !m || mac(p) !== m) return null;
  try {
    const d = JSON.parse(Buffer.from(p, 'base64url'));
    const a = d.exp > now() && D.adminById(d.id);
    return a && d.v === stamp(a) ? d.id : null;
  } catch { return null; }
}
const cookie = (req, n) => (req.headers.cookie || '').split(/;\s*/).map(x => x.split('=')).find(x => x[0] === n)?.[1];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const ALLOWED_THEMES = new Set(['obsidian', 'frosted', 'cyber', 'royal', 'minimal']);
const indexHtmlPath = path.join(__dirname, '..', 'public', 'index.html');
let uiBuildCache = { mtimeMs: 0, hash: '00000000' };
function getUiBuild() {
  try {
    const st = fs.statSync(indexHtmlPath);
    if (st.mtimeMs !== uiBuildCache.mtimeMs) {
      const buf = fs.readFileSync(indexHtmlPath);
      const hash = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 8);
      uiBuildCache = { mtimeMs: st.mtimeMs, hash };
    }
  } catch {}
  return uiBuildCache;
}
function getPanelRelease() {
  const ui = getUiBuild();
  const seq = Math.max(1, Math.floor(+D.getSetting('panel_update_seq', '1') || 1));
  const rawTheme = D.getSetting('ui_theme', 'obsidian');
  const theme = ALLOWED_THEMES.has(rawTheme) ? rawTheme : 'obsidian';
  const title = D.getSetting('panel_update_title', 'Panel Theme & Performance Update');
  const notes = D.getSetting('panel_update_notes', 'New visual themes, faster navigation, and improved alignment.');
  const at = +D.getSetting('panel_update_at', '0') || 0;
  return {
    version: pkg.version,
    hash: ui.hash,
    seq,
    buildId: `${pkg.version}-${ui.hash}-r${seq}`,
    theme,
    title,
    notes,
    at,
  };
}

const fails = new Map();
const regLimits = new Map();
const wrap = fn => (req, res) => Promise.resolve(fn(req, res)).catch(e => { console.error(e); res.status(500).json({ error: e.message }); });
const auth = (req, res, next) => {
  const a = D.adminById(readToken(cookie(req, 'sid')));
  if (!a) return res.status(401).json({ error: 'Please sign in' });
  req.admin = a; next();
};
const needSuper = (req, res, next) => req.admin.role === 'super' ? next() : res.status(403).json({ error: 'Super admin only' });
const needResellerAdmin = (req, res, next) => ['super', 'admin'].includes(req.admin.role) ? next() : res.status(403).json({ error: 'Reseller admin access required' });
const needNotSuspended = (req, res, next) => {
  if (req.admin?.active) return next();
  const contact = D.getAdminContact();
  return res.status(403).json({
    activationRequired: true,
    adminContactPhone: contact,
    error: `Your account is suspended. Contact Admin on WhatsApp (${contact}).`,
  });
};
const needActive = (req, res, next) => {
  if (D.isActive(req.admin)) return next();
  const contact = D.getAdminContact();
  return res.status(402).json({
    activationRequired: true,
    adminContactPhone: contact,
    error: `Activation required! Free accounts can only use bot security restrictions — you cannot add files or change panel settings. Contact Admin on WhatsApp: ${contact}`,
  });
};
const parseDuration = b => {
  if (b?.planId) {
    const p = db.prepare('SELECT days, hours FROM plans WHERE id=?').get(b.planId);
    return p ? { d: Math.max(0, Math.floor(+p.days) || 0), h: Math.max(0, Math.floor(+p.hours) || 0) } : { d: 0, h: 0 };
  }
  const d = Math.max(0, Math.min(3650, Math.floor(+b?.days) || 0));
  const h = Math.max(0, Math.min(87600, Math.floor(+b?.hours) || 0));
  return { d, h };
};
function detectPublicUrl(req) {
  if (config.PUBLIC_URL) return config.PUBLIC_URL;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.get('host') || '').split(',')[0].trim();
  if (!host || /^(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i.test(host)) return D.getPublicUrl();
  const url = `${proto}://${host}`.replace(/\/$/, '');
  if (D.getSetting('auto_public_url', '') !== url) D.setSetting('auto_public_url', url);
  return url;
}

function mount(app) {
  // Lightweight, un-metered health probe (never writes SQLite or inflates req_stats).
  app.get('/health', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    try { sessions.ensureAlive(); } catch {}
    let connected = 0;
    for (const s of sessions.sessions.values()) {
      if (s.state === 'connected') connected++;
    }
    res.json({
      ok: true,
      sessions: sessions.count(),
      connected,
      uptime: Math.floor(process.uptime()),
      rssMb: Math.round(process.memoryUsage().rss / 1048576),
      storagePersistent: !!config.DATA_DIR_PERSISTENT,
    });
  });

  // Live HTTP & API request metering (feeds Super Admin traffic metrics + per-user counters).
  app.use((req, res, next) => {
    const p = req.path || '/';
    const isApi = p.startsWith('/api');
    if ((p === '/' || isApi || p.startsWith('/pay')) && p !== '/api/public/version') {
      const uid = readToken(cookie(req, 'sid'));
      D.recordStat({ http: 1, api: isApi ? 1 : 0, adminId: uid || null });
    }
    next();
  });

  // Account data must never be cached or shared between visitors.
  app.use('/api', (req, res, next) => { res.setHeader('Cache-Control', 'private, no-store'); res.setHeader('Vary', 'Cookie'); next(); });

  // CSRF guard: state-changing API calls must be JSON (browsers can't send that cross-site without CORS).
  app.use('/api', (req, res, next) => { try { sessions.ensureAlive(); } catch {} next(); });
  app.use('/api', (req, res, next) => (req.method === 'GET' || req.is('json')) ? next() : res.status(415).json({ error: 'JSON required' }));

  const setSessionCookie = (req, res, id) => {
    res.setHeader('Set-Cookie', `sid=${makeToken(id)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${60 * 86400}${req.secure ? '; Secure' : ''}`);
  };

  const view = a => {
    const wa = sessions.status(a.session_id);
    const st = store.load(a.session_id);
    return {
      id: a.id, username: a.username, name: a.name, phone: a.phone || '', role: a.role, parent_id: a.parent_id || 0,
      brandName: st.brandName || '', botName: store.brandOf(st),
      active: !!a.active, expires_at: a.expires_at, unlimited: a.expires_at === -1, created: a.created, last_seen: a.last_seen || 0,
      running: D.isActive(a),
      wa: { state: wa.state, number: wa.number, error: wa.error, restrictedUntil: wa.restrictedUntil || 0 },
      usage: { httpReqs: a.req_count || 0, waMsgs: a.wa_msgs || 0, waCmds: a.wa_cmds || 0, guardHits: a.guard_hits || 0 },
    };
  };

  app.get('/api/public/version', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.json(getPanelRelease());
  });

  app.get('/api/public/config', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.json({
      botName: config.BOT_NAME,
      version: pkg.version,
      allowSignup: D.getSetting('allow_signup', '1') === '1',
      defaultSignupDays: Math.max(0, Math.floor(+D.getSetting('default_signup_days', '0') || 0)),
      adminContactPhone: D.getAdminContact(),
      release: getPanelRelease(),
    });
  });

  app.post('/api/register', wrap((req, res) => {
    if (D.getSetting('allow_signup', '1') !== '1') {
      return res.status(403).json({ error: 'Public account creation is currently disabled by the administrator.' });
    }
    if (regLimits.size > 500) for (const [k, v] of regLimits) if (now() - v.t >= 3600000) regLimits.delete(k);
    const ip = req.ip, rl = regLimits.get(ip) || { n: 0, t: now() };
    if (rl.n >= 20 && now() - rl.t < 3600000) return res.status(429).json({ error: 'Too many signup attempts. Try again later.' });

    const b = req.body || {};
    const username = String(b.username || '').trim();
    const password = String(b.password || '');
    const name = String(b.name || '').trim().slice(0, 50) || username;
    const rawPhone = String(b.phone || '').trim();
    const phone = rawPhone.replace(/\D/g, '').slice(0, 20);

    if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username)) {
      return res.status(400).json({ error: 'Username must be 3-30 characters (letters, numbers, _, ., -)' });
    }
    if (password.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
    if (rawPhone && phone.length < 8) return res.status(400).json({ error: 'Enter a valid WhatsApp number with country code (e.g. 923001234567)' });
    if (D.adminByUser(username)) return res.status(409).json({ error: 'That username is already taken' });

    regLimits.set(ip, { n: rl.n + 1, t: rl.t });
    const defDays = Math.max(0, Math.min(3650, Math.floor(+D.getSetting('default_signup_days', '0') || 0)));
    const u = D.createAdmin({ username, password, name, phone, role: 'user', days: defDays, unlimited: false });
    if (phone) {
      const st = store.load(u.session_id);
      st.mention ||= {};
      st.mention.number = phone;
      store.save(u.session_id);
    }
    D.recordStat({ signup: 1, adminId: u.id });
    D.logActivity({
      adminId: u.id, sessionId: u.session_id, type: 'signup',
      title: 'Customer Account Created',
      detail: `@${u.username} (${u.name})${phone ? ' · +' + phone : ''}`,
      actor: `@${u.username}`,
    });
    setSessionCookie(req, res, u.id);
    res.json({ ok: true, user: view(u) });
  }));

  app.post('/api/login', wrap((req, res) => {
    if (fails.size > 500) for (const [k, v] of fails) if (now() - v.t >= 600000) fails.delete(k);
    const ip = req.ip, f = fails.get(ip) || { n: 0, t: now() };
    if (f.n >= 8 && now() - f.t < 600000) return res.status(429).json({ error: 'Too many failed attempts. Try again in 10 minutes.' });
    const a = D.adminByUser(String(req.body.username || ''));
    if (!a || !D.checkPw(req.body.password || '', a.pass)) { fails.set(ip, { n: f.n + 1, t: now() }); return res.status(401).json({ error: 'Incorrect username or password' }); }
    fails.delete(ip);
    D.logActivity({ adminId: a.id, sessionId: a.session_id, type: 'login', title: 'Panel Sign-In', detail: `Role: ${a.role}`, actor: `@${a.username}` });
    setSessionCookie(req, res, a.id);
    res.json({ ok: true, role: a.role });
  }));
  app.post('/api/signout', (req, res) => { res.setHeader('Set-Cookie', 'sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0'); res.json({ ok: true }); });

  app.get('/api/me', auth, (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.json({
      ...view(req.admin),
      freeMode: req.admin.role !== 'super' && !!req.admin.active && !D.isActive(req.admin),
      adminContactPhone: D.getAdminContact(),
      publicUrl: detectPublicUrl(req),
      version: pkg.version,
      defaultBotName: config.BOT_NAME,
      currency: config.CURRENCY_CODE,
      currencySymbol: config.CURRENCY_SYMBOL,
      release: getPanelRelease(),
    });
  });

  app.post('/api/profile', auth, needActive, wrap((req, res) => {
    const b = req.body || {};
    const a = req.admin;
    if (typeof b.name === 'string') {
      const n = b.name.trim().slice(0, 50);
      if (n.length < 2) return res.status(400).json({ error: 'Name must be at least 2 characters' });
      db.prepare('UPDATE admins SET name=? WHERE id=?').run(n, a.id);
    }
    if (typeof b.brandName === 'string') {
      const st = store.load(a.session_id);
      st.brandName = b.brandName.trim().slice(0, 40);
      store.save(a.session_id);
    }
    if (b.phone !== undefined) {
      const raw = String(b.phone || '').trim();
      const ph = raw.replace(/\D/g, '').slice(0, 20);
      if (raw && ph.length < 8) return res.status(400).json({ error: 'Enter a valid WhatsApp number with country code' });
      db.prepare('UPDATE admins SET phone=? WHERE id=?').run(ph, a.id);
    }
    if (b.newPassword) {
      if (!D.checkPw(String(b.currentPassword || ''), a.pass)) {
        return res.status(400).json({ error: 'Current password is incorrect' });
      }
      if (String(b.newPassword).length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters' });
      }
      db.prepare('UPDATE admins SET pass=? WHERE id=?').run(D.hashPw(String(b.newPassword)), a.id);
      if (a.id === req.admin.id) setSessionCookie(req, res, a.id); // stay signed in after changing your own password
      D.logActivity({ adminId: a.id, sessionId: a.session_id, type: 'admin_action', title: 'Password Updated', detail: 'User changed own password', actor: `@${a.username}` });
    }
    res.json({ ok: true, user: view(D.adminById(a.id)) });
  }));

  app.get('/api/history', auth, (req, res) => {
    const type = String(req.query.type || 'all');
    const q = String(req.query.q || '').trim().slice(0, 60);
    const items = D.listActivity({ adminId: req.admin.id, type, search: q, limit: 120 });
    const a = D.adminById(req.admin.id);
    res.json({
      items,
      usage: { httpReqs: a.req_count || 0, waMsgs: a.wa_msgs || 0, waCmds: a.wa_cmds || 0, guardHits: a.guard_hits || 0 },
    });
  });

  // ---------- WhatsApp connection (QR / pairing code) ----------
  app.post('/api/wa/connect', auth, needNotSuspended, wrap(async (req, res) => {
    const id = req.admin.session_id;
    let phone = req.body.phone ? String(req.body.phone).replace(/\D/g, '') : null;
    if (phone && phone.length < 8) return res.status(400).json({ error: 'Enter the number with country code (e.g. 923001234567)' });
    const ex = sessions.get(id);
    if (ex && ex.state === 'connected') return res.json({ ok: true });
    const hasPaired = sessions.hasCreds(id);
    if (!ex && !hasPaired && sessions.count() >= config.MAX_SESSIONS) return res.status(503).json({ error: 'Server full' });
    D.logActivity({
      adminId: req.admin.id, sessionId: id, type: 'wa_connect',
      title: phone ? 'Pairing Code Requested' : 'WhatsApp Link Started',
      detail: phone ? `+${phone}` : 'QR / Saved auth session',
      actor: `@${req.admin.username}`,
    });
    if (!phone && (ex?.registered || hasPaired)) {
      await sessions.start(id, null, 0, true);
      return res.json({ ok: true });
    }
    await sessions.logout(id);
    await sessions.start(id, phone);
    res.json({ ok: true });
  }));
  app.get('/api/wa/status', auth, (req, res) => res.json(sessions.status(req.admin.session_id)));
  app.post('/api/wa/logout', auth, wrap(async (req, res) => { await sessions.logout(req.admin.session_id); res.json({ ok: true }); }));

  // ---------- products, stock, price groups & paid file links ----------
  const own = (req, id) => { const p = D.product(id); return p && p.admin_id === req.admin.id ? p : null; };
  app.get('/api/price-groups', auth, (req, res) => res.json(D.listPriceGroups(req.admin.id)));
  app.post('/api/price-groups', auth, needActive, (req, res) => {
    const r = D.addPriceGroup(req.admin.id, req.body || {});
    if (r.error) return res.status(400).json({ error: r.error });
    res.json({ ok: true, group: r.group });
  });
  app.delete('/api/price-groups/:id', auth, needActive, (req, res) => {
    if (!D.deletePriceGroup(req.admin.id, Math.floor(+req.params.id) || 0)) return res.status(404).json({ error: 'Price group not found' });
    res.json({ ok: true });
  });

  app.get('/api/products', auth, (req, res) => {
    const gMap = new Map(D.listPriceGroups(req.admin.id).map(g => [g.id, g.name]));
    const rows = db.prepare('SELECT * FROM products WHERE admin_id=? AND active=1 ORDER BY id DESC').all(req.admin.id);
    res.json(rows.map(p => ({
      ...p,
      item_type: p.item_type || 'account',
      price_group_name: gMap.get(p.price_group_id) || '',
      stock: (p.item_type === 'file') ? 1 : D.stockCount(p.id),
      sold: (p.item_type === 'file')
        ? db.prepare("SELECT COUNT(*) n FROM orders WHERE product_id=? AND status='delivered'").get(p.id).n
        : db.prepare("SELECT COUNT(*) n FROM stock WHERE product_id=? AND status='sold'").get(p.id).n,
    })));
  });
  const resellerAmt = v => Math.max(0, D.roundMoney(v) || 0);
  app.post('/api/products', auth, needActive, (req, res) => {
    const b = req.body || {};
    const itemType = b.itemType === 'file' ? 'file' : 'account';
    const name = String(b.name || '').trim().slice(0, 80);
    const description = String(b.description || '').trim().slice(0, 300);
    const pgId = Math.floor(+b.priceGroupId) || 0;
    const grp = pgId ? D.getPriceGroup(req.admin.id, pgId) : null;
    if (pgId && !grp) return res.status(400).json({ error: 'Selected price group was not found' });
    const amt = grp ? grp.price : D.roundMoney(b.price);
    if (!name || !(amt > 0)) return res.status(400).json({ error: 'Name and price (or price group) are required' });

    const fileUrl = itemType === 'file' ? String(b.fileUrl || '').trim().slice(0, 1000) : '';
    const filePass = itemType === 'file' ? String(b.filePassword || '').trim().slice(0, 100) : '';
    if (itemType === 'file' && !/^https?:\/\/\S+/i.test(fileUrl)) {
      return res.status(400).json({ error: 'Enter a valid download link starting with http:// or https://' });
    }
    const d = itemType === 'file' ? 0 : Math.max(0, Math.min(3650, Math.floor(+b.days) || 0));
    const h = itemType === 'file' ? 0 : Math.max(0, Math.min(87600, Math.floor(+b.hours) || 0));
    const r = db.prepare(
      'INSERT INTO products(admin_id,name,description,price,days,hours,item_type,file_url,file_password,price_group_id) VALUES(?,?,?,?,?,?,?,?,?,?)'
    ).run(req.admin.id, name, description, amt, d, h, itemType, fileUrl, filePass, grp ? grp.id : 0);
    db.prepare('UPDATE products SET reseller_price=? WHERE id=?').run(resellerAmt(b.resellerPrice), r.lastInsertRowid);
    res.json({ id: r.lastInsertRowid, product: D.product(r.lastInsertRowid) });
  });
  app.put('/api/products/:id', auth, needActive, (req, res) => {
    const cur = own(req, req.params.id);
    if (!cur || !cur.active) return res.status(404).json({ error: 'Not found' });
    const b = req.body || {};
    const name = b.name !== undefined ? String(b.name || '').trim().slice(0, 80) : cur.name;
    const description = b.description !== undefined ? String(b.description || '').trim().slice(0, 300) : cur.description;
    const pgId = b.priceGroupId !== undefined ? (Math.floor(+b.priceGroupId) || 0) : cur.price_group_id;
    const grp = pgId ? D.getPriceGroup(req.admin.id, pgId) : null;
    if (pgId && !grp && b.priceGroupId !== undefined) return res.status(400).json({ error: 'Selected price group was not found' });
    const amt = grp && b.priceGroupId !== undefined ? grp.price : (b.price !== undefined ? D.roundMoney(b.price) : cur.price);
    if (!name || !(amt > 0)) return res.status(400).json({ error: 'Valid name and price required' });
    const fileUrl = cur.item_type === 'file'
      ? (b.fileUrl !== undefined ? String(b.fileUrl || '').trim().slice(0, 1000) : cur.file_url)
      : cur.file_url;
    if (cur.item_type === 'file' && !/^https?:\/\/\S+/i.test(fileUrl)) return res.status(400).json({ error: 'Valid download URL required' });
    const filePass = cur.item_type === 'file' && b.filePassword !== undefined ? String(b.filePassword || '').trim().slice(0, 100) : cur.file_password;
    db.prepare('UPDATE products SET name=?, description=?, price=?, file_url=?, file_password=?, price_group_id=? WHERE id=?')
      .run(name, description, amt, fileUrl, filePass, grp ? grp.id : 0, cur.id);
    if (b.resellerPrice !== undefined) db.prepare('UPDATE products SET reseller_price=? WHERE id=?').run(resellerAmt(b.resellerPrice), cur.id);
    res.json({ ok: true, product: D.product(cur.id) });
  });
  app.delete('/api/products/:id', auth, needActive, (req, res) => {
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

  // ---------- per-number customer accounts & wallet balance ----------
  app.get('/api/customers', auth, (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 40);
    const customers = D.listCustomerAccounts(req.admin.id, { q, limit: 300 });
    const txns = D.listWalletTxns(req.admin.id, { limit: 60 });
    let totalBalance = 0, totalSpent = 0, activeCount = 0;
    for (const c of customers) {
      totalBalance += Number(c.balance) || 0;
      totalSpent += Number(c.total_spent) || 0;
      if (c.active) activeCount++;
    }
    for (const c of customers) c.is_reseller = D.isResellerPhone(req.admin.id, c.phone);
    res.json({
      customers,
      txns,
      totalBalance: D.roundMoney(totalBalance),
      totalSpent: D.roundMoney(totalSpent),
      activeCount,
    });
  });

  app.get('/api/customers/txns', auth, (req, res) => {
    const customerId = Math.floor(+req.query.customerId) || null;
    const phone = String(req.query.phone || '').trim();
    res.json(D.listWalletTxns(req.admin.id, { customerId, phone, limit: 120 }));
  });

  app.post('/api/customers/balance', auth, needActive, wrap(async (req, res) => {
    const b = req.body || {};
    const mode = ['deduct', 'sub'].includes(String(b.mode || '').toLowerCase()) ? 'deduct' : 'add';
    const r = D.adjustCustomerBalance({
      adminId: req.admin.id,
      phone: b.phone,
      label: b.label || '',
      amount: b.amount,
      mode,
      note: b.note || (mode === 'deduct' ? 'Panel deduction' : 'Panel top-up'),
      actor: '@' + req.admin.username,
    });
    if (r.error) return res.status(400).json({ error: r.error });

    let notified = false;
    if (b.notify !== false) {
      const prefix = store.load(req.admin.session_id).prefix || '.';
      const jid = r.account.phone + '@s.whatsapp.net';
      const msg = mode === 'deduct'
        ? `💳 *Balance Updated*\n📱 Account: *+${r.account.phone}*\n➖ Deducted: *-${config.money(Math.abs(r.delta))}*\n💰 *Current Balance: ${config.money(r.account.balance)}*\n🆔 Ref: \`${r.txn.id}\``
        : `💳 *Payment Added to Your Account!*\n━━━━━━━━━━━━━━━━━━\n📱 Account: *+${r.account.phone}*\n➕ Added: *+${config.money(r.delta)}*\n💰 *Current Balance: ${config.money(r.account.balance)}*\n🆔 Ref: \`${r.txn.id}\`\n\nUse *${prefix}buy* in private chat to select a tool and purchase instantly.`;
      notified = await pay.send(req.admin, jid, msg).catch(() => false);
    }
    res.json({ ok: true, account: r.account, txn: r.txn, created: r.created, notified });
  }));

  app.post('/api/customers/:id/toggle', auth, needActive, (req, res) => {
    const updated = D.setCustomerAccountActive(req.admin.id, Math.floor(+req.params.id) || 0, !!req.body?.active);
    if (!updated) return res.status(404).json({ error: 'Customer account not found' });
    D.logActivity({
      adminId: req.admin.id, type: 'wallet',
      title: `${updated.active ? 'Activated' : 'Suspended'} customer +${updated.phone}`,
      actor: '@' + req.admin.username,
    });
    res.json({ ok: true, account: updated });
  });

  app.delete('/api/customers/:id', auth, needActive, (req, res) => {
    const ok = D.deleteCustomerAccount(req.admin.id, Math.floor(+req.params.id) || 0);
    if (!ok) return res.status(404).json({ error: 'Customer account not found' });
    res.json({ ok: true });
  });

  // ---------- firmware & cloud file links (MediaFire / Google Drive / chat extract) ----------
  app.get('/api/links', auth, (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const provider = String(req.query.provider || '').trim().slice(0, 40);
    res.json(D.listFirmwareLinks(req.admin.id, { q, provider, limit: 800 }));
  });

  app.post('/api/links', auth, needActive, wrap((req, res) => {
    const b = req.body || {};
    const url = String(b.url || '').trim();
    if (!/^https?:\/\/\S+/i.test(url)) return res.status(400).json({ error: 'Enter a valid download URL starting with http:// or https://' });
    const provider = String(b.provider || '').trim() || detectProvider(url);
    const title = String(b.title || '').trim();
    const password = String(b.password || '').trim();
    const notes = String(b.notes || '').trim();
    const r = D.upsertFirmwareLink(req.admin.id, {
      url, provider, title, password, notes, forceTitle: true,
      source_chat: 'Manual',
      sender_name: '@' + req.admin.username,
    });
    res.json({ ok: true, link: r?.link });
  }));

  app.post('/api/links/import', auth, needActive, wrap((req, res) => {
    const rawText = String(req.body?.text || '').trim();
    if (!rawText) return res.status(400).json({ error: 'Paste chat text or links first' });
    const items = extractFirmwareLinksFromText(rawText, {
      includeAllUrls: true,
      sourceChat: String(req.body?.sourceLabel || 'Chat Import').trim().slice(0, 80) || 'Chat Import',
    });
    if (!items.length) return res.status(400).json({ error: 'No download URLs (MediaFire, Google Drive, MEGA, etc.) found in that text' });
    const resBulk = D.bulkUpsertFirmwareLinks(req.admin.id, items);
    D.logActivity({
      adminId: req.admin.id, type: 'links',
      title: `Imported ${resBulk.total} firmware links`,
      detail: `${resBulk.inserted} new · ${resBulk.updated} updated`,
      actor: '@' + req.admin.username,
    });
    res.json({ ok: true, detected: items.length, inserted: resBulk.inserted, updated: resBulk.updated });
  }));

  app.put('/api/links/:id', auth, needActive, wrap((req, res) => {
    const b = req.body || {};
    const url = String(b.url || '').trim();
    if (!/^https?:\/\/\S+/i.test(url)) return res.status(400).json({ error: 'Enter a valid download URL' });
    const updated = D.updateFirmwareLink(req.admin.id, Math.floor(+req.params.id) || 0, {
      url,
      provider: String(b.provider || '').trim() || detectProvider(url),
      title: b.title,
      password: b.password,
      notes: b.notes,
    });
    if (!updated) return res.status(404).json({ error: 'Link not found' });
    res.json({ ok: true, link: updated });
  }));

  app.delete('/api/links/:id', auth, needActive, (req, res) => {
    if (!D.deleteFirmwareLink(req.admin.id, Math.floor(+req.params.id) || 0)) {
      return res.status(404).json({ error: 'Link not found' });
    }
    res.json({ ok: true });
  });

  // ---------- learning hub (.learn models & methods) ----------
  app.get('/api/learn', auth, (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const brand = String(req.query.brand || '').trim().slice(0, 40);
    const includeGlobal = req.query.own !== '1';
    const items = D.listLearn(req.admin.id, { q, brand, includeGlobal })
      .map(r => ({ ...r, editable: r.admin_id === req.admin.id }));
    const brands = D.listLearnBrands(req.admin.id, includeGlobal);
    const tools = D.listLearnTools(req.admin.id)
      .map(tool => ({ ...tool, editable: tool.admin_id === req.admin.id }));
    const toolSupport = D.listLearnToolSupport(req.admin.id);
    res.json({ items, brands, tools, toolSupport });
  });
  app.post('/api/learn/tools', auth, needActive, wrap((req, res) => {
    const name = String(req.body?.name || '').trim().slice(0, 80);
    if (!name) return res.status(400).json({ error: 'Tool name is required' });
    const tool = D.addLearnTool(req.admin.id, name, req.admin.role === 'super' && req.body?.isGlobal);
    res.json({ ok: true, tool });
  }));
  app.delete('/api/learn/tools/:id', auth, needActive, wrap((req, res) => {
    if (!D.deleteLearnTool(+req.params.id, req.admin.id, req.admin.role === 'super')) {
      return res.status(404).json({ error: 'Tool not found or cannot be deleted' });
    }
    res.json({ ok: true });
  }));
  app.post('/api/learn/:id/tool-support', auth, needActive, wrap((req, res) => {
    const guide = D.getLearn(+req.params.id);
    if (!guide || (guide.admin_id !== req.admin.id && !guide.is_global)) {
      return res.status(404).json({ error: 'Model not found' });
    }
    const tool = D.listLearnTools(req.admin.id).find(x => x.id === +(req.body?.toolId || 0));
    if (!tool) return res.status(400).json({ error: 'Select a tool from your Tools tab first' });
    const input = req.body || {};
    const fileUrl = String(input.fileUrl || input.file_url || '').trim();
    if (fileUrl) {
      let parsed;
      try { parsed = new URL(fileUrl); } catch { return res.status(400).json({ error: 'File link must be a valid http or https URL' }); }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return res.status(400).json({ error: 'File link must use http or https' });
      }
    }
    const support = D.saveLearnToolSupport(
      req.admin.id, guide.id, tool.id, {
        verified: input.verified,
        imei: input.imei,
        network: input.network,
        demo: input.demo,
        frp: input.frp,
        baseband: input.baseband,
        notes: input.notes,
        file_url: fileUrl,
      },
      req.admin.role === 'super' && input.isGlobal
    );
    res.json({ ok: true, support });
  }));
  app.delete('/api/learn/:id/tool-support/:toolId', auth, needActive, wrap((req, res) => {
    const guide = D.getLearn(+req.params.id);
    if (!guide || (guide.admin_id !== req.admin.id && !guide.is_global)) {
      return res.status(404).json({ error: 'Model not found' });
    }
    if (!D.deleteLearnToolSupport(req.admin.id, guide.id, +req.params.toolId)) {
      return res.status(404).json({ error: 'Your model-tool support entry was not found' });
    }
    res.json({ ok: true });
  }));
  app.post('/api/learn', auth, needActive, (req, res) => {
    const b = req.body || {};
    const title = String(b.title || '').trim().slice(0, 120);
    const code = String(b.code || '').trim().slice(0, 40);
    const brand = String(b.brand || '').trim().slice(0, 40);
    const cpu = String(b.cpu || '').trim().slice(0, 60);
    const tool_support = String(b.toolSupport || b.tool_support || '').trim().slice(0, 1000);
    const repair_mode = String(b.repairMode || b.repair_mode || '').trim().slice(0, 120);
    const body = String(b.body || '').trim().slice(0, 8000);
    if (!title) return res.status(400).json({ error: 'Model title is required' });
    const is_global = req.admin.role === 'super' && b.isGlobal ? 1 : 0;
    const r = D.upsertLearn({ admin_id: req.admin.id, title, code, brand, cpu, tool_support, repair_mode, body, is_global });
    res.json({ ok: true, updated: r.updated, item: { ...r.row, editable: true } });
  });
  app.put('/api/learn/:id', auth, needActive, (req, res) => {
    const b = req.body || {};
    const existing = D.getLearn(+req.params.id);
    if (!existing || existing.admin_id !== req.admin.id) return res.status(404).json({ error: 'Model guide not found' });
    const title = String(b.title || '').trim().slice(0, 120);
    const code = String(b.code || '').trim().slice(0, 40);
    const brand = String(b.brand || '').trim().slice(0, 40);
    const cpu = String(b.cpu || '').trim().slice(0, 60);
    const tool_support = String(b.toolSupport || b.tool_support || '').trim().slice(0, 1000);
    const repair_mode = String(b.repairMode || b.repair_mode || '').trim().slice(0, 120);
    const body = String(b.body || '').trim().slice(0, 8000);
    if (!title) return res.status(400).json({ error: 'Model title is required' });
    const is_global = req.admin.role === 'super' && b.isGlobal ? 1 : 0;
    const row = D.updateLearn(existing.id, req.admin.id, { title, code, brand, cpu, tool_support, repair_mode, body, is_global });
    res.json({ ok: true, item: { ...row, editable: true } });
  });
  app.post('/api/learn/bulk', auth, needActive, (req, res) => {
    const b = req.body || {};
    const rawItems = Array.isArray(b.items) ? b.items.slice(0, 200) : [];
    const defaultBrand = String(b.defaultBrand || '').trim().slice(0, 40);
    const defaultGlobal = req.admin.role === 'super' && b.isGlobal ? 1 : 0;
    const cleaned = rawItems
      .map(it => ({
        title: String(it?.title || '').trim().slice(0, 120),
        code: String(it?.code || '').trim().slice(0, 40),
        brand: String(it?.brand || defaultBrand || '').trim().slice(0, 40),
        cpu: String(it?.cpu || '').trim().slice(0, 60),
        tool_support: String(it?.tool_support || it?.toolSupport || '').trim().slice(0, 1000),
        repair_mode: String(it?.repair_mode || it?.repairMode || '').trim().slice(0, 120),
        body: String(it?.body || '').trim().slice(0, 8000),
        is_global: defaultGlobal,
      }))
      .filter(it => it.title);
    if (!cleaned.length) return res.status(400).json({ error: 'Enter at least one model title' });
    const r = D.bulkUpsertLearn(req.admin.id, cleaned, defaultGlobal);
    res.json({ ok: true, ...r });
  });
  app.delete('/api/learn/:id', auth, needActive, (req, res) => {
    if (!D.deleteLearn(+req.params.id, req.admin.id)) return res.status(404).json({ error: 'Model guide not found' });
    res.json({ ok: true });
  });

  // ---------- permanent sold-out history (never deleted) ----------
  app.get('/api/soldout', auth, (req, res) => {
    const q = String(req.query.q || '').trim().slice(0, 80);
    const type = String(req.query.type || 'all').trim();
    res.json(D.listSoldHistory(req.admin.id, { q, type, limit: 1000 }));
  });

  // ---------- orders ----------
  app.get('/api/orders', auth, (req, res) => res.json(db.prepare(
    `SELECT o.*, p.name product, COALESCE(s.username, NULLIF(p.file_url, '')) cred FROM orders o JOIN products p ON p.id=o.product_id LEFT JOIN stock s ON s.id=o.stock_id WHERE o.admin_id=? ORDER BY o.created DESC LIMIT 200`).all(req.admin.id)
    .map(o => ({ ...o, customer: o.chat_jid.split('@')[0] }))));
  app.post('/api/orders/:id/approve', auth, needActive, wrap(async (req, res) => {
    const o = D.order(req.params.id);
    if (!o || o.admin_id !== req.admin.id) return res.status(404).json({ error: 'Not found' });
    const r = await pay.deliver(o.id);
    res.json({ result: r.err || (r.already ? 'already delivered' : r.nostock ? 'out of stock' : 'delivered') });
  }));
  app.post('/api/orders/:id/verify', auth, needActive, wrap(async (req, res) => {
    const o = D.order(req.params.id);
    if (!o || o.admin_id !== req.admin.id) return res.status(404).json({ error: 'Order not found' });
    if (o.provider !== 'binance') return res.status(400).json({ error: 'Only Binance Pay orders support API verification' });
    const r = await pay.verifyBinanceOrder(o.id);
    if (r.err) return res.status(400).json({ error: r.err });
    res.json({
      ok: true,
      paid: !!r.paid,
      status: r.status || o.status,
      result: r.paid ? (r.already ? 'already delivered' : r.nostock ? 'paid · out of stock' : 'verified & delivered') : `Binance status: ${r.status || 'PENDING'}`,
    });
  }));
  app.post('/api/orders/:id/reject', auth, needActive, wrap(async (req, res) => {
    const o = D.order(req.params.id);
    if (!o || o.admin_id !== req.admin.id || o.status === 'delivered') return res.status(400).json({ error: 'This order cannot be rejected' });
    db.prepare("UPDATE orders SET status='rejected' WHERE id=?").run(o.id);
    D.logActivity({ adminId: req.admin.id, type: 'order', title: `Order ${o.id} Rejected`, detail: `+${o.chat_jid.split('@')[0]}`, actor: `@${req.admin.username}` });
    await pay.send(req.admin, o.chat_jid, `❌ Order ${o.id} was rejected. Please contact the owner if you have any questions.`);
    res.json({ ok: true });
  }));

  // ---------- dashboard numbers ----------
  app.get('/api/stats', auth, (req, res) => {
    const id = req.admin.id, g = (sql, ...a) => db.prepare(sql).get(...a).n;
    const meRow = D.adminById(id) || req.admin;
    const out = {
      revenue: g("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE admin_id=? AND status='delivered'", id),
      revenue30: g("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE admin_id=? AND status='delivered' AND delivered_at>?", id, now() - 30 * DAY),
      orders: g('SELECT COUNT(*) n FROM orders WHERE admin_id=?', id),
      needs: g("SELECT COUNT(*) n FROM orders WHERE admin_id=? AND status IN ('review','paid')", id),
      products: g('SELECT COUNT(*) n FROM products WHERE admin_id=? AND active=1', id),
      stock: g("SELECT COUNT(*) n FROM stock WHERE status='available' AND product_id IN (SELECT id FROM products WHERE admin_id=? AND active=1)", id),
      bot: {
        httpReqs: meRow.req_count || 0,
        waMsgs: meRow.wa_msgs || 0,
        waCmds: meRow.wa_cmds || 0,
        guardHits: meRow.guard_hits || 0,
      },
    };
    if (req.admin.role === 'admin') {
      const subRows = db.prepare('SELECT session_id, active, expires_at FROM admins WHERE parent_id=?').all(id);
      const connectedSub = subRows.filter(r => sessions.get(r.session_id)?.state === 'connected').length;
      out.reseller = {
        total: subRows.length,
        running: subRows.filter(r => D.isActive(r)).length,
        connected: connectedSub,
      };
    }
    if (req.admin.role === 'super') {
      const nonSuper = db.prepare("SELECT role, session_id, active, expires_at, created FROM admins WHERE role!='super'").all();
      const connectedBots = nonSuper.filter(r => sessions.get(r.session_id)?.state === 'connected').length
        + (sessions.get(req.admin.session_id)?.state === 'connected' ? 1 : 0);
      const dayAgo = now() - DAY;
      out.platform = {
        totalAccounts: nonSuper.length,
        users: nonSuper.filter(r => r.role === 'user').length,
        admins: nonSuper.length,
        resellers: nonSuper.filter(r => ['admin', 'reseller'].includes(r.role)).length,
        running: nonSuper.filter(r => D.isActive(r)).length,
        expiring: nonSuper.filter(r => r.active && r.expires_at > now() && r.expires_at <= now() + 7 * DAY).length,
        suspendedOrExpired: nonSuper.filter(r => !D.isActive(r)).length,
        todaySignups: nonSuper.filter(r => (r.created || 0) >= dayAgo).length,
        connectedBots,
        activeSessions: sessions.count(),
        maxSessions: config.MAX_SESSIONS,
        revenue: g("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE status='delivered'"),
        allowSignup: D.getSetting('allow_signup', '1') === '1',
        defaultSignupDays: Math.max(0, Math.floor(+D.getSetting('default_signup_days', '0') || 0)),
        adminContactPhone: D.getAdminContact(),
        system: {
          dataDir: config.DATA_DIR,
          dataDirPersistent: !!config.DATA_DIR_PERSISTENT,
          nodeVersion: process.version,
          sqliteDriver: D.sqliteDriver || 'sqlite',
          uptimeSec: Math.floor(process.uptime()),
        },
        traffic: D.getTrafficStats(),
      };
    }
    res.json(out);
  });

  // ---------- supplier API (serial / IMEI services) ----------
  const supplierView = req => {
    const s = store.load(req.admin.session_id).supplier || {};
    return { url: s.url || '', username: s.username || '', connected: !!s.key, allowed: s.allowed || [] };
  };
  app.get('/api/supplier', auth, needActive, (req, res) => res.json(supplierView(req)));
  app.post('/api/supplier/services', auth, needActive, wrap(async (req, res) => {
    const st = store.load(req.admin.session_id), old = st.supplier || {}, b = req.body || {};
    const cfg = {
      url: String(b.url || old.url || '').trim().slice(0, 200),
      username: String(b.username || old.username || '').trim().slice(0, 100),
      key: String(b.key || '').trim().slice(0, 200),
      allowed: old.allowed || [],
    };
    // A saved key is only reused for the address it was saved with.
    const same = cfg.url === old.url && cfg.username === old.username;
    if (!cfg.key && same) cfg.key = old.key;
    if (!cfg.url || !cfg.username || !cfg.key) return res.status(400).json({ error: 'Enter API URL, username and API key' });
    let services;
    try { services = await supplier.listServices(cfg); } catch (e) { return res.status(400).json({ error: e.message }); }
    if (!same) cfg.allowed = []; // service IDs differ between suppliers
    st.supplier = cfg;
    store.save(req.admin.session_id);
    res.json({ ...supplierView(req), services });
  }));
  app.post('/api/supplier/allowed', auth, needActive, wrap(async (req, res) => {
    const st = store.load(req.admin.session_id);
    if (!st.supplier?.key) return res.status(400).json({ error: 'Connect the API first' });
    const ids = new Set((Array.isArray(req.body?.ids) ? req.body.ids : []).map(String).slice(0, 100));
    let services;
    try { services = await supplier.listServices(st.supplier); } catch (e) { return res.status(400).json({ error: e.message }); }
    const prices = req.body?.prices || {};
    st.supplier.allowed = services.filter(s => ids.has(s.id)).map(s => {
      const p = prices[s.id];
      return p === undefined || p === '' || !(Number(p) >= 0) ? s : { ...s, price: Number(p) };
    });
    store.save(req.admin.session_id);
    res.json({ ok: true, count: st.supplier.allowed.length });
  }));

  app.post('/api/supplier/test', auth, needActive, wrap(async (req, res) => {
    const cfg = store.load(req.admin.session_id).supplier;
    if (!cfg?.key) return res.status(400).json({ error: 'Connect the API first' });
    const ref = String(req.body?.reference || '').trim().slice(0, 40);
    res.json({ steps: await supplier.testConnection(cfg, ref), orders: credits.recent(req.admin.id) });
  }));

  // Prices this bot owner charges their own customers for .service
  const retailGate = (req, res, next) => (D.isActive(req.admin) || credits.access(req.admin.id).shared) ? next() : needActive(req, res, next);
  app.get('/api/supplier/retail', auth, retailGate, (req, res) => {
    const src = credits.source(req.admin), saved = store.load(req.admin.session_id).serviceRetail || {};
    res.json({ services: (src?.cfg.allowed || []).map(s => ({ id: s.id, name: s.name,
      cost: src.shared ? credits.money(credits.priceOf(s)) : s.credit, price: saved[s.id] ?? '' })) });
  });
  app.post('/api/supplier/retail', auth, retailGate, wrap(async (req, res) => {
    const st = store.load(req.admin.session_id), out = { ...(st.serviceRetail || {}) };
    for (const [id, v] of Object.entries(req.body?.prices || {}).slice(0, 100)) {
      const n = Number(v);
      if (v !== '' && n > 0 && n <= 1e7) out[id] = Math.round(n * 100) / 100;
      else delete out[id];
    }
    st.serviceRetail = out;
    store.save(req.admin.session_id);
    res.json({ ok: true });
  }));

  // Which services one customer number may order, and at what price
  app.get('/api/supplier/client/:phone', auth, retailGate, (req, res) => {
    const phone = D.normPhone(req.params.phone), st = store.load(req.admin.session_id), src = credits.source(req.admin);
    const mine = st.clientServices?.[phone] || {};
    res.json({ services: (src?.cfg.allowed || []).map(s => ({ id: s.id, name: s.name,
      cost: src.shared ? credits.money(credits.priceOf(s)) : s.credit, allowed: mine[s.id] > 0,
      price: mine[s.id] ?? st.serviceRetail?.[s.id] ?? '' })) });
  });
  app.post('/api/supplier/client/:phone', auth, retailGate, wrap(async (req, res) => {
    const phone = D.normPhone(req.params.phone), st = store.load(req.admin.session_id);
    if (!phone) return res.status(400).json({ error: 'Invalid number' });
    const out = {};
    for (const [id, v] of Object.entries(req.body?.services || {}).slice(0, 100)) {
      const n = Math.round(Number(v) * 100) / 100;
      if (!(n > 0 && n <= 1e7)) return res.status(400).json({ error: 'Every ticked service needs a price above 0' });
      out[id] = n;
    }
    st.clientServices = { ...(st.clientServices || {}), [phone]: out };
    store.save(req.admin.session_id);
    res.json({ ok: true, count: Object.keys(out).length });
  }));

  // Free offers: chosen services, for everyone or one number, for a limited time
  const freeList = req => (store.load(req.admin.session_id).freeServices || []).filter(r => r.until > Date.now());
  const freeView = req => {
    const names = Object.fromEntries((credits.source(req.admin)?.cfg.allowed || []).map(s => [s.id, s.name]));
    return { services: Object.entries(names).map(([id, name]) => ({ id, name })),
      rules: freeList(req).map(r => ({ ...r, name: names[r.serviceId] || r.serviceId })) };
  };
  app.get('/api/supplier/free', auth, retailGate, (req, res) => res.json(freeView(req)));
  app.post('/api/supplier/free', auth, retailGate, wrap(async (req, res) => {
    const st = store.load(req.admin.session_id), b = req.body || {};
    let list = freeList(req);
    if (b.remove) {
      list = list.filter(r => r.key !== String(b.remove));
    } else {
      const phone = String(b.phone || '').trim() ? D.normPhone(b.phone) : '*';
      const hours = Number(b.hours), limit = Math.floor(Number(b.limit));
      const ids = (Array.isArray(b.ids) ? b.ids : []).map(String).filter(id => freeView(req).services.some(s => s.id === id));
      if (!phone) return res.status(400).json({ error: 'Invalid number' });
      if (!ids.length) return res.status(400).json({ error: 'Tick at least one service' });
      if (!(hours > 0 && hours <= 17520) || !(limit >= 0)) return res.status(400).json({ error: 'Invalid duration or limit' });
      for (const serviceId of ids) {
        const key = `${serviceId}:${phone}`;
        list = list.filter(r => r.key !== key);
        list.push({ key, serviceId, phone, limit, until: Date.now() + hours * 3600000 });
      }
    }
    st.freeServices = list.slice(-500);
    store.save(req.admin.session_id);
    res.json(freeView(req));
  }));

  // ---------- shared API access & credit (super admin only) ----------
  app.get('/api/supplier/users', auth, needSuper, (req, res) => res.json({ users: credits.users() }));
  app.post('/api/supplier/users/:id', auth, needSuper, wrap(async (req, res) => {
    const u = D.adminById(+req.params.id);
    if (!u || u.role === 'super') return res.status(404).json({ error: 'User not found' });
    const b = req.body || {};
    try {
      if (b.shared !== undefined) credits.setShared(u.id, !!b.shared);
      if (b.amount !== undefined) credits.adjust(u.id, b.amount);
    } catch (e) { return res.status(400).json({ error: e.message }); }
    D.logActivity({ adminId: req.admin.id, sessionId: req.admin.session_id, type: 'admin_action', title: 'Service access updated', detail: `@${u.username} ${JSON.stringify(b).slice(0, 100)}`, actor: `@${req.admin.username}` });
    res.json({ ok: true, ...credits.access(u.id) });
  }));
  app.get('/api/supplier/me', auth, (req, res) => {
    const a = credits.access(req.admin.id), src = credits.source(req.admin);
    res.json({ shared: !!a.shared, balance: credits.money(a.balance),
      services: src?.shared ? src.cfg.allowed.map(s => ({ name: s.name, price: credits.money(credits.priceOf(s)) })) : [] });
  });

  // ---------- payment gateway settings ----------
  app.get('/api/gateway', auth, (req, res) => {
    const g = D.gateway(req.admin), j = g.jazzcash || {}, bn = g.binance || {}, pub = detectPublicUrl(req);
    res.json({
      binance: { enabled: !!bn.enabled, currency: bn.currency || 'USDT', apiKey: bn.apiKey || '', hasSecret: !!bn.apiSecret },
      jazzcash: { enabled: !!j.enabled, mode: j.mode || 'sandbox', merchantId: j.merchantId || '', hasPassword: !!j.password, hasSalt: !!j.salt },
      manual: g.manual || '',
      binanceWebhookUrl: pub ? pub + '/pay/webhook/binance' : '',
      returnUrl: pub ? pub + '/pay/return/jazzcash' : '',
      ipnUrl: pub ? pub + '/pay/ipn/jazzcash' : '',
    });
  });
  app.post('/api/gateway', auth, needActive, (req, res) => {
    const g = D.gateway(req.admin), b = req.body, j = g.jazzcash || {}, bn = g.binance || {};
    if (b.binance !== undefined) {
      g.binance = {
        enabled: !!b.binance?.enabled,
        currency: String(b.binance?.currency || 'USDT').trim().toUpperCase().slice(0, 10) || 'USDT',
        apiKey: String(b.binance?.apiKey || '').trim(),
        apiSecret: String(b.binance?.apiSecret || '').trim() || bn.apiSecret || '',
      };
    }
    if (b.jazzcash !== undefined) {
      g.jazzcash = {
        enabled: !!b.jazzcash?.enabled,
        mode: b.jazzcash?.mode === 'live' ? 'live' : 'sandbox',
        merchantId: String(b.jazzcash?.merchantId || '').trim(),
        password: b.jazzcash?.password || j.password || '',
        salt: b.jazzcash?.salt || j.salt || '',
      };
    }
    if (b.manual !== undefined) g.manual = String(b.manual || '').slice(0, 500);
    D.setGateway(req.admin.id, g); res.json({ ok: true });
  });
  app.post('/api/gateway/binance/test', auth, needActive, wrap(async (req, res) => {
    const g = D.gateway(req.admin), bn = g.binance || {}, b = req.body || {};
    const cfg = {
      apiKey: String(b.apiKey || bn.apiKey || '').trim(),
      apiSecret: String(b.apiSecret || bn.apiSecret || '').trim(),
    };
    if (!cfg.apiKey || !cfg.apiSecret) return res.status(400).json({ error: 'Enter both Binance Pay API Key and Secret Key' });
    try {
      const r = await binance.testConnection(cfg);
      res.json({ ok: true, certificates: r.certificates, message: 'Binance Pay API connected successfully!' });
    } catch (e) {
      res.status(400).json({ error: e.message || 'Binance Pay connection failed' });
    }
  }));

  // ---------- Chat export tab (each account sees only its own chats) ----------
  const myChats = async admin => {
    const rows = chatlog.list(admin.session_id);
    const s = sessions.get(admin.session_id);
    if (s?.sock && s.state === 'connected' && rows.some(r => r.jid.endsWith('@g.us'))) {
      const groups = await s.sock.groupFetchAllParticipating().catch(() => ({}));
      for (const r of rows) r.title = groups[r.jid]?.subject || r.title;
    }
    return rows;
  };
  app.get('/api/chats', auth, wrap(async (req, res) => res.json({
    on: !!store.load(req.admin.session_id).chatSave,
    chats: await myChats(req.admin),
  })));
  app.post('/api/chats/settings', auth, needActive, (req, res) => {
    store.load(req.admin.session_id).chatSave = !!req.body?.on;
    store.save(req.admin.session_id);
    res.json({ ok: true });
  });
  app.get('/api/chats/export', auth, wrap(async (req, res) => {
    const chat = (await myChats(req.admin)).find(c => c.jid === req.query.jid);
    if (!chat) return res.status(404).json({ error: 'Chat not found' });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="chat-${chat.jid.replace(/[^0-9-]/g, '')}.html"`);
    res.send(chatlog.toHtml(chat.title, chatlog.read(req.admin.session_id, chat.jid)));
  }));
  app.delete('/api/chats', auth, (req, res) => { chatlog.clear(req.admin.session_id); res.json({ ok: true }); });

  // A reseller's own saved chats, viewed by the admin who created that account (or by super admin for anyone).
  const manageableAccount = (req, res) => {
    const target = D.db.prepare('SELECT * FROM admins WHERE id=?').get(+req.params.id);
    if (!target || target.role === 'super') return res.status(404).json({ error: 'Account not found' }), null;
    if (req.admin.role !== 'super' && target.parent_id !== req.admin.id) return res.status(403).json({ error: 'Not your account' }), null;
    return target;
  };
  app.get('/api/resellers/:id/chats', [auth, needResellerAdmin], wrap(async (req, res) => {
    const target = manageableAccount(req, res);
    if (!target) return;
    res.json({ on: !!store.load(target.session_id).chatSave, chats: await myChats(target) });
  }));
  app.post('/api/resellers/:id/chats/settings', [auth, needResellerAdmin], (req, res) => {
    const target = manageableAccount(req, res);
    if (!target) return;
    store.load(target.session_id).chatSave = !!req.body?.on;
    store.save(target.session_id);
    res.json({ ok: true });
  });
  app.get('/api/resellers/:id/chats/export', [auth, needResellerAdmin], wrap(async (req, res) => {
    const target = manageableAccount(req, res);
    if (!target) return;
    const chat = (await myChats(target)).find(c => c.jid === req.query.jid);
    if (!chat) return res.status(404).json({ error: 'Chat not found' });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="chat-${chat.jid.replace(/[^0-9-]/g, '')}.html"`);
    res.send(chatlog.toHtml(chat.title, chatlog.read(target.session_id, chat.jid)));
  }));

  // ---------- Post tab ----------
  app.get('/api/post', auth, (req, res) => res.json({
    job: post.status(req.admin.session_id),
    blockStatus: store.load(req.admin.session_id).blockStatus !== false,
  }));
  app.post('/api/post', auth, needActive, wrap(async (req, res) => {
    const text = String(req.body?.text || '').trim().slice(0, 4000);
    if (!text) return res.status(400).json({ error: 'Write the post first' });
    const s = sessions.get(req.admin.session_id);
    if (!s?.sock) return res.status(400).json({ error: 'Link WhatsApp first' });
    try { res.json({ job: await post.start(s, { text }) }); }
    catch (e) { res.status(400).json({ error: e.message }); }
  }));
  app.post('/api/post/stop', auth, (req, res) => res.json({ stopped: post.stop(req.admin.session_id) }));
  app.post('/api/post/settings', auth, needActive, (req, res) => {
    store.load(req.admin.session_id).blockStatus = !!req.body?.blockStatus;
    store.save(req.admin.session_id);
    res.json({ ok: true });
  });

  // ---------- Mention tab ----------
  app.get('/api/mentions', auth, (req, res) => {
    const st = store.load(req.admin.session_id);
    const tools = db.prepare('SELECT name FROM products WHERE admin_id=? AND active=1').all(req.admin.id);
    res.json({
      ...mentions.clean(st.toolMentions),
      commandEmoji: st.react === undefined ? '✅' : st.react,
      tools: [...new Set(tools.map(t => mentions.toolName(t.name)).filter(Boolean))],
    });
  });
  app.post('/api/mentions', auth, needActive, (req, res) => {
    const st = store.load(req.admin.session_id);
    st.toolMentions = mentions.clean(req.body);
    if (typeof req.body?.commandEmoji === 'string') st.react = req.body.commandEmoji.trim().slice(0, 8) || 'off';
    store.save(req.admin.session_id);
    res.json({ ok: true });
  });

  // ---------- bot commands, reaction & group auto-guard settings ----------
  const CORE_CMDS = new Set(['menu', 'cmd', 'setreact']);
  app.get('/api/bot/settings', auth, (req, res) => {
    const st = store.load(req.admin.session_id);
    const out = {
      brandName: st.brandName || '',
      botName: store.brandOf(st),
      defaultBrand: config.BOT_NAME,
      prefix: st.prefix,
      mode: st.mode,
      react: st.react === undefined ? '✅' : st.react,
      menuStyle: st.menuStyle || 'app',
      disabled: st.disabled || [],
      guard: st.guard,
      badWords: st.badWords,
      mention: st.mention,
      rules: st.rules,
      soldGroupJid: st.soldGroupJid || '',
      soldNotify: st.soldNotify !== false,
      commands: registry.map(c => ({
        name: c.name, alias: c.alias, category: c.category, desc: c.desc,
        owner: !!c.owner, group: !!c.group, admin: !!c.admin, botAdmin: !!c.botAdmin,
        core: CORE_CMDS.has(c.name),
      })),
    };
    if (req.admin.role === 'super') {
      out.globalSoldGroupJid = D.getSetting('dev_sold_group_jid', '');
      out.globalSoldGroupOn = D.getSetting('dev_sold_group_global', '0') === '1';
    }
    res.json(out);
  });
  app.get('/api/bot/groups', auth, wrap(async (req, res) => {
    const s = sessions.get(req.admin.session_id);
    if (!s || s.state !== 'connected') return res.json({ connected: false, groups: [] });
    const raw = await s.sock.groupFetchAllParticipating().catch(() => ({}));
    const groups = Object.entries(raw || {}).map(([jid, g]) => ({
      jid,
      subject: String(g?.subject || jid),
      members: g?.size || g?.participants?.length || 0,
    })).sort((a, b) => a.subject.localeCompare(b.subject));
    res.json({ connected: true, groups });
  }));
  app.post('/api/bot/settings', auth, needActive, (req, res) => {
    const st = store.load(req.admin.session_id);
    const b = req.body || {};
    if (typeof b.brandName === 'string') {
      st.brandName = b.brandName.trim().slice(0, 40);
    }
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
      if (['warnings', 'keywords'].includes(b.mention.mode)) st.mention.mode = b.mention.mode;
      if (b.mention.cooldownSec !== undefined) st.mention.cooldownSec = Math.max(30, Math.min(3600, Math.floor(+b.mention.cooldownSec) || 60));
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
    if (b.soldGroupJid !== undefined) {
      const gid = String(b.soldGroupJid || '').trim().slice(0, 80);
      if (gid && !/@g\.us$/i.test(gid)) return res.status(400).json({ error: 'Invalid WhatsApp Group JID (must end with @g.us)' });
      st.soldGroupJid = gid;
    }
    if (b.soldNotify !== undefined) st.soldNotify = !!b.soldNotify;
    if (req.admin.role === 'super') {
      if (b.globalSoldGroupJid !== undefined) {
        const gg = String(b.globalSoldGroupJid || '').trim().slice(0, 80);
        if (gg && !/@g\.us$/i.test(gg)) return res.status(400).json({ error: 'Invalid Developer Group JID (must end with @g.us)' });
        D.setSetting('dev_sold_group_jid', gg);
      }
      if (b.globalSoldGroupOn !== undefined) D.setSetting('dev_sold_group_global', b.globalSoldGroupOn ? '1' : '0');
    }
    store.save(req.admin.session_id);
    D.logActivity({ adminId: req.admin.id, sessionId: req.admin.session_id, type: 'admin_action', title: 'Bot Settings Updated', detail: `Prefix ${st.prefix} · Mode ${st.mode}`, actor: `@${req.admin.username}` });
    res.json({ ok: true });
  });
  app.post('/api/bot/post-rule', auth, needActive, wrap(async (req, res) => {
    const s = sessions.get(req.admin.session_id);
    if (!s || s.state !== 'connected') return res.status(400).json({ error: 'Connect WhatsApp first' });
    if ((s.restrictedUntil || 0) > Date.now()) {
      return res.status(429).json({ error: 'WhatsApp account is in a temporary restriction cooldown. Broadcasts are paused to protect your account.' });
    }
    s.locks ||= new Set();
    if (s.locks.has('broadcast')) {
      return res.status(409).json({ error: 'A broadcast is already running. Please wait for it to finish.' });
    }
    const st = store.load(req.admin.session_id);
    const { target, channelLinkOrJid, updateText, includeRule = true, tagAll = false } = req.body || {};
    s.locks.add('broadcast');
    let result;
    try {
      result = await publishRules({
        sock: s.sock, session: s, rules: st.rules, target: target === 'channel' ? 'channel' : 'all_groups',
        channelInput: channelLinkOrJid, updateText, includeRule: includeRule !== false, tagAll: !!tagAll,
      });
    } finally {
      s.locks.delete('broadcast');
    }
    if (target === 'channel' && result.targetJid) {
      st.rules.channelJid = result.targetJid;
      store.save(req.admin.session_id);
    }
    D.logActivity({ adminId: req.admin.id, sessionId: req.admin.session_id, type: 'command', title: `Published Rule Update (${target})`, detail: `Sent to ${result.sentCount} destination(s)`, actor: `@${req.admin.username}` });
    res.json({ ok: true, ...result });
  }));

  // ---------- reseller management (accessible inside Admin panel & Super Admin panel) ----------
  const formatAccountRow = a => ({
    ...view(a),
    revenue: db.prepare("SELECT COALESCE(SUM(amount),0) n FROM orders WHERE admin_id=? AND status='delivered'").get(a.id).n,
    orders: db.prepare('SELECT COUNT(*) n FROM orders WHERE admin_id=?').get(a.id).n,
  });
  const canManageChild = (actor, target) => {
    if (!target || target.role === 'super') return false;
    if (actor.role === 'super') return true;
    return actor.role === 'admin' && target.parent_id === actor.id && target.role === 'reseller';
  };
  const capResellerDuration = (actor, reqBody) => {
    const isUnlim = !!reqBody.unlimited;
    if (actor.role === 'super') {
      if (isUnlim) return { unlimited: true, d: 0, h: 0 };
      return { unlimited: false, ...parseDuration(reqBody) };
    }
    // Admins with finite expiry cannot create/extend child resellers beyond their own remaining expiry.
    const { d, h } = parseDuration(reqBody);
    if (actor.expires_at === -1) return { unlimited: isUnlim, d: isUnlim ? 0 : d, h: isUnlim ? 0 : h };
    const maxMs = Math.max(D.HOUR, actor.expires_at - now());
    if (isUnlim || D.ttlMs(d, h) > maxMs) {
      const remHours = Math.max(1, Math.floor(maxMs / D.HOUR));
      return { unlimited: false, d: Math.floor(remHours / 24), h: remHours % 24 };
    }
    return { unlimited: false, d, h };
  };

  app.get('/api/resellers', [auth, needResellerAdmin], (req, res) => {
    const rows = req.admin.role === 'super'
      ? db.prepare("SELECT * FROM admins WHERE role!='super' ORDER BY id DESC").all()
      : db.prepare('SELECT * FROM admins WHERE parent_id=? ORDER BY id DESC').all(req.admin.id);
    res.json(rows.map(formatAccountRow));
  });
  app.post('/api/resellers', [auth, needResellerAdmin, needActive], wrap((req, res) => {
    const b = req.body || {};
    const { username, password, name } = b;
    const rawPhone = String(b.phone || '').trim();
    const phone = rawPhone.replace(/\D/g, '').slice(0, 20);
    if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username || '') || String(password || '').length < 6) {
      return res.status(400).json({ error: 'Username must be 3-30 letters/numbers and the password at least 6 characters' });
    }
    if (rawPhone && phone.length < 8) return res.status(400).json({ error: 'Enter a valid WhatsApp number with country code' });
    const { unlimited, d, h } = capResellerDuration(req.admin, b);
    const durLabel = unlimited ? 'Unlimited' : D.fmtDuration(d, h);
    if (!unlimited && !durLabel) return res.status(400).json({ error: 'Choose a plan, Unlimited, or enter custom hours/days' });
    if (D.adminByUser(username)) return res.status(409).json({ error: 'That username is already taken' });

    const role = req.admin.role === 'super'
      ? (['user', 'admin', 'reseller'].includes(b.role) ? b.role : 'admin')
      : 'reseller';
    const created = D.createAdmin({
      username, password, name: String(name || username).trim().slice(0, 50), phone,
      days: d, hours: h, role, parentId: req.admin.role === 'super' ? 0 : req.admin.id, unlimited,
    });
    const rawBrand = typeof b.brandName === 'string' ? b.brandName.trim().slice(0, 40) : '';
    const inheritedBrand = (!rawBrand && req.admin.role !== 'super') ? (store.load(req.admin.session_id).brandName || '') : '';
    const initBrand = rawBrand || inheritedBrand;
    if (phone || initBrand) {
      const st = store.load(created.session_id);
      if (phone) { st.mention ||= {}; st.mention.number = phone; }
      if (initBrand) st.brandName = initBrand;
      store.save(created.session_id);
    }
    D.logActivity({
      adminId: created.id, sessionId: created.session_id, type: 'admin_action',
      title: `Created ${role} account @${created.username}`,
      detail: `By @${req.admin.username} · ${durLabel}`,
      actor: `@${req.admin.username}`,
    });
    res.json({ id: created.id, account: formatAccountRow(created) });
  }));
  app.post('/api/resellers/:id/extend', [auth, needResellerAdmin, needActive], (req, res) => {
    const t = D.adminById(req.params.id);
    if (!canManageChild(req.admin, t)) return res.status(404).json({ error: 'Account not found' });
    const { unlimited, d, h } = capResellerDuration(req.admin, req.body || {});
    const durLabel = D.fmtDuration(d, h);
    if (!unlimited && !durLabel) return res.status(400).json({ error: 'Choose a valid plan, Unlimited, or custom hours/days' });
    const updated = D.extendAdmin(t.id, d, req.body?.planId ? 'plan' : (unlimited ? 'unlimited' : 'custom'), unlimited, h);
    D.logActivity({ adminId: t.id, sessionId: t.session_id, type: 'admin_action', title: `Extended @${t.username}`, detail: unlimited ? 'Set to Unlimited' : `+${durLabel}`, actor: `@${req.admin.username}` });
    res.json({ expires_at: updated.expires_at, unlimited: updated.expires_at === -1 });
  });
  app.post('/api/resellers/:id/set', [auth, needResellerAdmin], wrap(async (req, res) => {
    const t = D.adminById(req.params.id);
    if (!canManageChild(req.admin, t)) return res.status(404).json({ error: 'Account not found' });
    const b = req.body || {};
    if (b.active !== undefined) {
      const nextActive = (b.active && b.active !== '0' && b.active !== 'false') ? 1 : 0;
      db.prepare('UPDATE admins SET active=? WHERE id=?').run(nextActive, t.id);
      if (!nextActive) await sessions.pause(t.session_id);
      D.logActivity({ adminId: t.id, sessionId: t.session_id, type: 'admin_action', title: `${nextActive ? 'Activated' : 'Suspended'} @${t.username}`, actor: `@${req.admin.username}` });
    }
    if (b.password) {
      if (String(b.password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
      db.prepare('UPDATE admins SET pass=? WHERE id=?').run(D.hashPw(b.password), t.id);
      if (t.id === req.admin.id) setSessionCookie(req, res, t.id); // stay signed in after changing your own password
      D.logActivity({ adminId: t.id, sessionId: t.session_id, type: 'admin_action', title: `Password reset for @${t.username}`, actor: `@${req.admin.username}` });
    }
    if (req.admin.role === 'super' && ['user', 'admin', 'reseller'].includes(b.role)) {
      db.prepare('UPDATE admins SET role=? WHERE id=?').run(b.role, t.id);
    }
    if (typeof b.phone === 'string') {
      const phone = b.phone.replace(/\D/g, '').slice(0, 20);
      if (b.phone.trim() && phone.length < 8) return res.status(400).json({ error: 'Enter a valid WhatsApp number with country code' });
      db.prepare('UPDATE admins SET phone=? WHERE id=?').run(phone, t.id);
    }
    if (typeof b.brandName === 'string') {
      const st = store.load(t.session_id);
      st.brandName = b.brandName.trim().slice(0, 40);
      store.save(t.session_id);
    }
    res.json({ ok: true });
  }));
  app.post('/api/resellers/:id/disconnect', [auth, needResellerAdmin], wrap(async (req, res) => {
    const t = D.adminById(req.params.id);
    if (!canManageChild(req.admin, t)) return res.status(404).json({ error: 'Account not found' });
    await sessions.logout(t.session_id);
    D.logActivity({ adminId: t.id, sessionId: t.session_id, type: 'wa_disconnect', title: `WhatsApp Disconnected (@${t.username})`, detail: `By @${req.admin.username}`, actor: `@${req.admin.username}` });
    res.json({ ok: true });
  }));
  app.delete('/api/resellers/:id', [auth, needResellerAdmin], wrap(async (req, res) => {
    const t = D.adminById(req.params.id);
    if (!canManageChild(req.admin, t)) return res.status(404).json({ error: 'Account not found' });
    await sessions.logout(t.session_id, true);
    db.transaction(() => {
      db.prepare('DELETE FROM stock WHERE product_id IN (SELECT id FROM products WHERE admin_id=?)').run(t.id);
      for (const tbl of ['orders', 'products', 'price_groups', 'sub_log', 'activity_log', 'learn_guides', 'wallet_txns', 'customer_accounts', 'firmware_links']) db.prepare(`DELETE FROM ${tbl} WHERE admin_id=?`).run(t.id);
      db.prepare('UPDATE admins SET parent_id=0 WHERE parent_id=?').run(t.id);
      db.prepare('DELETE FROM admins WHERE id=?').run(t.id);
    })();
    D.logActivity({ adminId: req.admin.id, type: 'admin_action', title: `Deleted account @${t.username}`, actor: `@${req.admin.username}` });
    res.json({ ok: true });
  }));

  // ---------- super admin: platform users, history, settings & plans ----------
  const S = [auth, needSuper];
  app.get('/api/super/admins', S, (req, res) => res.json(db.prepare("SELECT * FROM admins WHERE role!='super' ORDER BY id DESC").all().map(formatAccountRow)));
  app.post('/api/super/admins', S, wrap((req, res) => {
    const b = req.body || {};
    const { username, password, name } = b;
    const rawPhone = String(b.phone || '').trim();
    const phone = rawPhone.replace(/\D/g, '').slice(0, 20);
    const unlimited = !!b.unlimited;
    const { d, h } = unlimited ? { d: 0, h: 0 } : parseDuration(b);
    const durLabel = unlimited ? 'Unlimited' : D.fmtDuration(d, h);
    if (!/^[A-Za-z0-9_.-]{3,30}$/.test(username || '') || String(password || '').length < 6) return res.status(400).json({ error: 'Username must be 3-30 letters/numbers and the password at least 6 characters' });
    if (rawPhone && phone.length < 8) return res.status(400).json({ error: 'Enter a valid WhatsApp number with country code' });
    if (!unlimited && !durLabel) return res.status(400).json({ error: 'Choose a plan, Unlimited, or enter custom hours/days' });
    if (D.adminByUser(username)) return res.status(409).json({ error: 'That username is already taken' });
    const role = ['user', 'admin', 'reseller'].includes(b.role) ? b.role : 'admin';
    const created = D.createAdmin({ username, password, name, phone, days: d, hours: h, role, unlimited });
    const rawBrand = typeof b.brandName === 'string' ? b.brandName.trim().slice(0, 40) : '';
    if (phone || rawBrand) {
      const st = store.load(created.session_id);
      if (phone) { st.mention ||= {}; st.mention.number = phone; }
      if (rawBrand) st.brandName = rawBrand;
      store.save(created.session_id);
    }
    D.logActivity({
      adminId: created.id, sessionId: created.session_id, type: 'admin_action',
      title: `Created ${role} account @${created.username}`,
      detail: `By Super Admin · ${durLabel}`,
      actor: `@${req.admin.username}`,
    });
    res.json({ id: created.id, account: formatAccountRow(created) });
  }));
  app.post('/api/super/admins/:id/extend', S, (req, res) => {
    const a = D.adminById(req.params.id);
    const unlimited = !!req.body?.unlimited;
    const { d, h } = unlimited ? { d: 0, h: 0 } : parseDuration(req.body || {});
    const durLabel = D.fmtDuration(d, h);
    if (!a || a.role === 'super' || (!unlimited && !durLabel)) return res.status(400).json({ error: 'Choose a valid plan, Unlimited, or custom hours/days' });
    const updated = D.extendAdmin(a.id, d, req.body?.planId ? 'plan' : (unlimited ? 'unlimited' : 'custom'), unlimited, h);
    D.logActivity({ adminId: a.id, sessionId: a.session_id, type: 'admin_action', title: `Extended @${a.username}`, detail: unlimited ? 'Set to Unlimited' : `+${durLabel}`, actor: `@${req.admin.username}` });
    res.json({ expires_at: updated.expires_at, unlimited: updated.expires_at === -1 });
  });
  app.post('/api/super/admins/:id/set', S, wrap(async (req, res) => {
    const a = D.adminById(req.params.id);
    if (!a || a.role === 'super') return res.status(404).json({ error: 'Not found' });
    if (req.body.active !== undefined) {
      const nextActive = (req.body.active && req.body.active !== '0' && req.body.active !== 'false') ? 1 : 0;
      db.prepare('UPDATE admins SET active=? WHERE id=?').run(nextActive, a.id);
      if (!nextActive) await sessions.pause(a.session_id);
      D.logActivity({ adminId: a.id, sessionId: a.session_id, type: 'admin_action', title: `${nextActive ? 'Activated' : 'Suspended'} @${a.username}`, actor: `@${req.admin.username}` });
    }
    if (req.body.password) {
      if (String(req.body.password).length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });
      db.prepare('UPDATE admins SET pass=? WHERE id=?').run(D.hashPw(req.body.password), a.id);
      if (a.id === req.admin.id) setSessionCookie(req, res, a.id); // stay signed in after changing your own password
      D.logActivity({ adminId: a.id, sessionId: a.session_id, type: 'admin_action', title: `Password reset for @${a.username}`, actor: `@${req.admin.username}` });
    }
    if (req.body.setFree) {
      db.prepare('UPDATE admins SET expires_at=0 WHERE id=?').run(a.id);
      D.logActivity({ adminId: a.id, sessionId: a.session_id, type: 'admin_action', title: `Set @${a.username} to Free Mode`, actor: `@${req.admin.username}` });
    }
    if (['user', 'admin', 'reseller'].includes(req.body.role)) {
      db.prepare('UPDATE admins SET role=? WHERE id=?').run(req.body.role, a.id);
    }
    res.json({ ok: true });
  }));
  app.delete('/api/super/admins/:id', S, wrap(async (req, res) => {
    const a = D.adminById(req.params.id);
    if (!a || a.role === 'super') return res.status(404).json({ error: 'Not found' });
    await sessions.logout(a.session_id, true);
    db.transaction(() => {
      db.prepare('DELETE FROM stock WHERE product_id IN (SELECT id FROM products WHERE admin_id=?)').run(a.id);
      for (const t of ['orders', 'products', 'price_groups', 'sub_log', 'activity_log', 'learn_guides', 'wallet_txns', 'customer_accounts', 'firmware_links']) db.prepare(`DELETE FROM ${t} WHERE admin_id=?`).run(a.id);
      db.prepare('UPDATE admins SET parent_id=0 WHERE parent_id=?').run(a.id);
      db.prepare('DELETE FROM admins WHERE id=?').run(a.id);
    })();
    D.logActivity({ adminId: req.admin.id, type: 'admin_action', title: `Deleted account @${a.username}`, actor: `@${req.admin.username}` });
    res.json({ ok: true });
  }));
  app.get('/api/super/history', S, (req, res) => {
    const adminId = Math.floor(+req.query.adminId) || null;
    const type = String(req.query.type || 'all');
    const search = String(req.query.q || '').trim().slice(0, 60);
    const limit = Math.max(1, Math.min(300, Math.floor(+req.query.limit) || 150));
    res.json({
      items: D.listActivity({ adminId, type, search, limit }),
      traffic: D.getTrafficStats(),
    });
  });
  app.get('/api/super/settings', S, (req, res) => {
    res.json({
      allowSignup: D.getSetting('allow_signup', '1') === '1',
      defaultSignupDays: Math.max(0, Math.floor(+D.getSetting('default_signup_days', '0') || 0)),
      adminContactPhone: D.getAdminContact(),
    });
  });
  app.post('/api/super/settings', S, (req, res) => {
    const b = req.body || {};
    if (b.allowSignup !== undefined) D.setSetting('allow_signup', b.allowSignup ? '1' : '0');
    if (b.defaultSignupDays !== undefined) {
      const d = Math.max(0, Math.min(3650, Math.floor(+b.defaultSignupDays) || 0));
      D.setSetting('default_signup_days', String(d));
    }
    if (b.adminContactPhone !== undefined) {
      const digits = String(b.adminContactPhone || '').replace(/\D/g, '').slice(0, 20);
      if (digits.length >= 8) D.setSetting('admin_contact_phone', digits);
    }
    D.logActivity({
      adminId: req.admin.id, type: 'admin_action', title: 'Updated Signup Settings',
      detail: `Signup: ${D.getSetting('allow_signup') === '1' ? 'Open' : 'Closed'} · Default days: ${D.getSetting('default_signup_days')} · Admin: ${D.getAdminContact()}`,
      actor: `@${req.admin.username}`,
    });
    res.json({
      ok: true,
      allowSignup: D.getSetting('allow_signup', '1') === '1',
      defaultSignupDays: Math.max(0, Math.floor(+D.getSetting('default_signup_days', '0') || 0)),
      adminContactPhone: D.getAdminContact(),
    });
  });

  // ---------- zero-wipe selective file updater & full live backup/restore (Super Admin) ----------
  const appRootDir = path.resolve(__dirname, '..');
  const SAFE_ROOT_FILES = new Set(['config.js', 'index.js', 'package.json']);
  const SAFE_DIRS = ['lib', 'plugins', 'public'];
  function collectProjectFiles() {
    const out = [];
    for (const rf of SAFE_ROOT_FILES) {
      if (fs.existsSync(path.join(appRootDir, rf))) out.push(rf);
    }
    const walk = (absDir, relBase) => {
      if (!fs.existsSync(absDir)) return;
      for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
        const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
        const abs = path.join(absDir, ent.name);
        if (ent.isDirectory()) walk(abs, rel);
        else if (ent.isFile() && /\.(?:js|html|css|json|svg|png|txt)$/i.test(ent.name)) out.push(rel);
      }
    };
    for (const d of SAFE_DIRS) walk(path.join(appRootDir, d), d);
    return out.sort();
  }
  function isAllowedPatchPath(relPath) {
    const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!clean || clean.includes('..') || clean.startsWith('.')) return null;
    if (SAFE_ROOT_FILES.has(clean)) return clean;
    const parts = clean.split('/');
    if (parts.length >= 2 && SAFE_DIRS.includes(parts[0]) && /\.(?:js|html|css|json|svg|png|txt)$/i.test(clean)) {
      return clean;
    }
    return null;
  }

  app.get('/api/super/project-files', S, (req, res) => {
    res.json({ files: collectProjectFiles(), dataDir: config.DATA_DIR, persistent: !!config.DATA_DIR_PERSISTENT });
  });

  app.get('/api/super/backup', S, wrap((req, res) => {
    D.checkpointDb();
    const dbPath = path.join(config.DATA_DIR, 'ikickpro.db');
    const dbB64 = fs.existsSync(dbPath) ? fs.readFileSync(dbPath).toString('base64') : '';
    const secretB64 = fs.existsSync(secretFile) ? fs.readFileSync(secretFile).toString('base64') : '';
    const sessionFiles = {};
    const sessRoot = path.join(config.DATA_DIR, 'sessions');
    const walkSess = (absDir, relBase) => {
      if (!fs.existsSync(absDir)) return;
      for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
        const rel = relBase ? `${relBase}/${ent.name}` : ent.name;
        const abs = path.join(absDir, ent.name);
        if (ent.isDirectory()) walkSess(abs, rel);
        else if (ent.isFile()) sessionFiles[rel] = fs.readFileSync(abs).toString('base64');
      }
    };
    walkSess(sessRoot, '');
    D.logActivity({
      adminId: req.admin.id, type: 'admin_action',
      title: 'Exported Full Live Backup',
      detail: `${Object.keys(sessionFiles).length} session file(s)`,
      actor: `@${req.admin.username}`,
    });
    res.json({
      format: 'ikickpro-backup-v1',
      created: now(),
      version: pkg.version,
      dbB64,
      secretB64,
      sessionFiles,
    });
  }));

  app.post('/api/super/restore', S, wrap(async (req, res) => {
    const b = req.body || {};
    if (b.format !== 'ikickpro-backup-v1' || typeof b.dbB64 !== 'string' || !b.dbB64.length) {
      return res.status(400).json({ error: 'Invalid backup file (expected ikickpro-backup-v1)' });
    }
    const dbBuf = Buffer.from(b.dbB64, 'base64');
    if (dbBuf.length < 100 || dbBuf.subarray(0, 15).toString('ascii') !== 'SQLite format 3') {
      return res.status(400).json({ error: 'Corrupt or invalid SQLite backup payload' });
    }
    D.saveRollingBackup(0);
    await sessions.stopAll().catch(() => {});
    fs.mkdirSync(config.DATA_DIR, { recursive: true });
    fs.writeFileSync(path.join(config.DATA_DIR, 'ikickpro.db.restore'), dbBuf);
    if (typeof b.secretB64 === 'string' && b.secretB64) {
      fs.writeFileSync(secretFile, Buffer.from(b.secretB64, 'base64'), { mode: 0o600 });
    }
    const sessRoot = path.join(config.DATA_DIR, 'sessions');
    if (b.sessionFiles && typeof b.sessionFiles === 'object') {
      for (const [relRaw, dataB64] of Object.entries(b.sessionFiles)) {
        const clean = String(relRaw || '').replace(/\\/g, '/').replace(/^\/+/, '');
        if (!clean || clean.includes('..')) continue;
        const abs = path.resolve(sessRoot, clean);
        if (!abs.startsWith(path.resolve(sessRoot) + path.sep)) continue;
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, Buffer.from(String(dataB64 || ''), 'base64'));
      }
    }
    res.json({ ok: true, restarting: !b.skipRestart, message: 'Backup staged and sessions saved! Restarting to load restored data.' });
    if (!b.skipRestart) {
      setTimeout(() => { try { D.db.close(); } catch {} process.exit(0); }, 350);
    }
  }));

  app.post('/api/super/patch-files', S, wrap(async (req, res) => {
    const b = req.body || {};
    const rawFiles = Array.isArray(b.files) ? b.files.slice(0, 30) : [];
    if (!rawFiles.length) return res.status(400).json({ error: 'Select at least one updated file to apply' });

    const staged = [];
    for (const item of rawFiles) {
      const targetRel = isAllowedPatchPath(item?.path);
      if (!targetRel) return res.status(400).json({ error: `Path not allowed for selective update: ${item?.path || '?'}` });
      if (typeof item?.contentB64 !== 'string') return res.status(400).json({ error: `Missing file contents for ${targetRel}` });
      staged.push({ targetRel, abs: path.join(appRootDir, targetRel), buf: Buffer.from(item.contentB64, 'base64') });
    }
    D.saveRollingBackup(0);
    for (const f of staged) {
      fs.mkdirSync(path.dirname(f.abs), { recursive: true });
      const tmp = f.abs + '.tmp_' + Date.now();
      fs.writeFileSync(tmp, f.buf);
      fs.renameSync(tmp, f.abs);
    }
    const updatedPaths = staged.map(s => s.targetRel);
    const hasBackendChange = updatedPaths.some(p => p.endsWith('.js') || p === 'package.json');
    const shouldRestart = !!b.restart && hasBackendChange && !b.skipRestart;
    D.logActivity({
      adminId: req.admin.id, type: 'admin_action',
      title: `Patched ${updatedPaths.length} file(s) without wipe`,
      detail: updatedPaths.join(', ').slice(0, 280),
      actor: `@${req.admin.username}`,
    });
    res.json({ ok: true, updated: updatedPaths, hasBackendChange, restarting: shouldRestart });
    if (shouldRestart) {
      setTimeout(async () => {
        try { D.checkpointDb(); } catch {}
        try { await sessions.stopAll(); } catch {}
        try { D.db.close(); } catch {}
        process.exit(0);
      }, 450);
    }
  }));
  app.post('/api/super/theme', S, (req, res) => {
    const b = req.body || {};
    const theme = String(b.theme || '').trim().toLowerCase();
    if (b.theme !== undefined && !ALLOWED_THEMES.has(theme)) {
      return res.status(400).json({ error: 'Invalid theme selected' });
    }
    if (theme) D.setSetting('ui_theme', theme);
    if (typeof b.title === 'string') {
      D.setSetting('panel_update_title', b.title.trim().slice(0, 80) || 'Panel Theme & UI Update');
    }
    if (typeof b.notes === 'string') {
      D.setSetting('panel_update_notes', b.notes.trim().slice(0, 280) || 'A new panel experience is ready to apply.');
    }
    const pushUpdate = b.pushUpdate !== false;
    if (pushUpdate) {
      const nextSeq = Math.max(1, Math.floor(+D.getSetting('panel_update_seq', '1') || 1)) + 1;
      D.setSetting('panel_update_seq', String(nextSeq));
      D.setSetting('panel_update_at', String(now()));
    }
    const rel = getPanelRelease();
    D.logActivity({
      adminId: req.admin.id, type: 'admin_action', title: 'Published Panel Theme & Update',
      detail: `Theme: ${rel.theme} · Build ${rel.buildId}`,
      actor: `@${req.admin.username}`,
    });
    res.json({ ok: true, release: rel });
  });
  app.get('/api/super/plans', auth, (req, res) => res.json(db.prepare('SELECT * FROM plans ORDER BY (COALESCE(days,0)*24 + COALESCE(hours,0)), id').all()));
  app.post('/api/super/plans', S, (req, res) => {
    const d = Math.max(0, Math.min(3650, Math.floor(+req.body.days) || 0));
    const h = Math.max(0, Math.min(87600, Math.floor(+req.body.hours) || 0));
    const pr = Math.max(0, Math.round((+req.body.price || 0) * 100) / 100);
    if (!req.body.name || D.ttlMs(d, h) <= 0) return res.status(400).json({ error: 'Enter a name and valid hours or days' });
    db.prepare('INSERT INTO plans(name,days,hours,price) VALUES(?,?,?,?)').run(String(req.body.name).slice(0, 40), d, h, pr);
    res.json({ ok: true });
  });
  app.delete('/api/super/plans/:id', S, (req, res) => { db.prepare('DELETE FROM plans WHERE id=?').run(req.params.id); res.json({ ok: true }); });

  // ---------- customer payment pages / Binance Pay & JazzCash callbacks ----------
  const page = (title, body) => `<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><title>${esc(title)}</title><body style="font-family:system-ui;max-width:420px;margin:15vh auto;padding:16px;text-align:center">${body}`;
  app.get('/pay/:id', wrap(async (req, res) => {
    const o = D.order(req.params.id);
    if (!o) return res.status(404).send(page('Not found', '<h2>Order not found</h2>'));
    if (o.status === 'delivered') return res.send(page('Paid', '<h2>✅ This order is already paid</h2><p>Check your WhatsApp for the details.</p>'));
    if (o.provider === 'binance') {
      const r = await pay.verifyBinanceOrder(o.id);
      if (r.paid) return res.send(page('Payment Verified', '<h2>✅ Payment Verified</h2><p>Your account details have been delivered to your WhatsApp.</p>'));
      const url = /^https:\/\//i.test(o.pay_url || '') ? o.pay_url : '';
      if (url && o.status === 'pending') {
        return res.send(page('Binance Pay', `<h2>🟡 Binance Pay Checkout</h2><p>Order <b>${esc(o.id)}</b> · ${esc(config.money(o.amount))}</p><p><a href="${esc(url)}" style="display:inline-block;padding:12px 22px;background:#F0B90B;color:#111;font-weight:700;border-radius:10px;text-decoration:none">Open Binance Pay</a></p><p style="color:#666;font-size:13px">Your account will be delivered automatically on WhatsApp right after payment.</p>`));
      }
      return res.send(page('Status', `<h2>Order ${esc(o.id)}</h2><p>Current status: ${esc(r.status || o.status)}</p>`));
    }
    if (!['pending', 'failed'].includes(o.status) || o.provider !== 'jazzcash') return res.send(page('Closed', '<h2>This payment link is no longer active</h2>'));
    const admin = D.adminById(o.admin_id), j = D.gateway(admin).jazzcash, pub = detectPublicUrl(req);
    if (!D.isActive(admin) || !j?.enabled || !j.merchantId || !j.password || !j.salt || !pub) return res.send(page('Unavailable', '<h2>Online payment is not available right now</h2>'));
    const txnRef = 'T' + jazz.checkout(j, { billRef: o.id, txnRef: 'x', amountPkr: 1, returnUrl: 'x' }).fields.pp_TxnDateTime + D.rid(2).toUpperCase();
    db.prepare("UPDATE orders SET gw_ref=?, status='pending' WHERE id=?").run(txnRef, o.id);
    const f = jazz.checkout(j, { billRef: o.id, txnRef, amountPkr: o.amount, description: D.product(o.product_id).name, returnUrl: pub + '/pay/return/jazzcash' });
    res.send(page('Redirecting', `<h3>Redirecting to JazzCash…</h3><form id=f method=post action="${esc(f.action)}">${Object.entries(f.fields).map(([k, v]) => `<input type=hidden name="${esc(k)}" value="${esc(v)}">`).join('')}<noscript><button>Pay Now</button></noscript></form><script>document.getElementById('f').submit()</script>`));
  }));

  app.post('/pay/webhook/binance', wrap(async (req, res) => {
    const b = req.body || {};
    let data = b.data;
    if (typeof data === 'string') { try { data = JSON.parse(data); } catch { data = {}; } }
    const tradeNo = String(data?.merchantTradeNo || b.merchantTradeNo || '').trim().toUpperCase();
    if (tradeNo && /^[A-Z0-9]{4,32}$/.test(tradeNo)) {
      await pay.verifyBinanceOrder(tradeNo).catch(() => {});
    }
    res.json({ returnCode: 'SUCCESS', returnMessage: null });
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
