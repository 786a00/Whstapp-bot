const express = require('express');
const path = require('path');
const config = require('./config');
const D = require('./lib/db');
const sessions = require('./lib/session');
const web = require('./lib/web');
const { loadPlugins } = require('./lib/commands');

D.ensureSuper();
console.log(`${config.BOT_NAME}: ${loadPlugins()} commands loaded`);
console.log(`Storage: ${config.DATA_DIR} (${config.DATA_DIR_PERSISTENT ? 'persistent' : 'local folder'})`);
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));   // JazzCash posts form data
app.use((req, res, next) => { res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
app.use(express.static(path.join(__dirname, 'public')));
web.mount(app);
process.on('unhandledRejection', err => console.error('Unhandled rejection:', err));
process.on('uncaughtException', err => console.error('Uncaught exception:', err));

const server = app.listen(config.PORT, () => { console.log(`Panel: http://localhost:${config.PORT}`); sessions.restoreAll(); });

let keepAliveTimer = null;
if (config.KEEP_ALIVE) {
  keepAliveTimer = setInterval(() => {
    const base = config.PUBLIC_URL || D.getPublicUrl();
    if (!/^https?:\/\//i.test(base)) return;
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 5000);
    if (typeof to.unref === 'function') to.unref();
    fetch(`${base}/health`, { signal: ctl.signal }).catch(() => {}).finally(() => clearTimeout(to));
  }, config.KEEP_ALIVE_MS);
  if (typeof keepAliveTimer.unref === 'function') keepAliveTimer.unref();
}

let shuttingDown = false;
async function shutdown(sig) {
  if (shuttingDown) return;
  shuttingDown = true;
  if (keepAliveTimer) clearInterval(keepAliveTimer);
  console.log(`\n${sig}: shutting down cleanly…`);
  const forceExit = setTimeout(() => process.exit(0), 5000);
  if (typeof forceExit.unref === 'function') forceExit.unref();
  try {
    await sessions.stopAll();
  } catch {}
  server.close(() => {
    try { D.db.close(); } catch {}
    process.exit(0);
  });
  if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
