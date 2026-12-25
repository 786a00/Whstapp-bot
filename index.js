const express = require('express');
const path = require('path');
const config = require('./config');
const D = require('./lib/db');
const sessions = require('./lib/session');
const web = require('./lib/web');
const { loadPlugins } = require('./lib/commands');

D.ensureSuper();
D.saveRollingBackup();
D.seedInternationalMobileCatalog();
D.seedDefaultLearnTools();
console.log(`${config.BOT_NAME}: ${loadPlugins()} commands loaded`);
console.log(`Storage: ${config.DATA_DIR} (${config.DATA_DIR_PERSISTENT ? 'persistent' : 'local folder'})`);
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
const defaultJson = express.json({ limit: '200kb' });
const superUploadJson = express.json({ limit: '20mb' });
app.use((req, res, next) => (
  (req.path === '/api/super/restore' || req.path === '/api/super/patch-files')
    ? superUploadJson(req, res, next)
    : defaultJson(req, res, next)
));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));   // JazzCash posts form data
app.use((req, res, next) => { res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  lastModified: false,
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Surrogate-Control', 'no-store');
    }
  },
}));
web.mount(app);
process.on('unhandledRejection', err => console.error('Unhandled rejection:', err));
process.on('uncaughtException', err => console.error('Uncaught exception:', err));

// Restart diagnostics: a heartbeat is stored every 30s; on boot we compare it to find out how long the host kept the app asleep/killed.
function logBoot() {
  try {
    const last = +D.getSetting('hb_last', '0') || 0;
    const clean = D.getSetting('hb_clean', '0') === '1';
    if (last) {
      const gapSec = Math.round((Date.now() - last) / 1000);
      D.logActivity({
        type: 'system',
        title: clean ? 'Server restarted (graceful)' : 'Server was asleep / killed by host',
        detail: `Offline about ${gapSec >= 120 ? Math.round(gapSec / 60) + ' min' : gapSec + ' sec'} \u00b7 sessions auto-restored`,
        actor: 'system',
      });
    }
    D.setSetting('hb_clean', '0');
  } catch {}
}
logBoot();
const heartbeat = () => { try { D.setSetting('hb_last', String(Date.now())); } catch {} };
heartbeat();
const hbTimer = setInterval(heartbeat, 30000);
const supTimer = setInterval(() => { try { sessions.ensureAlive(true); } catch {} }, 60000);
for (const t of [hbTimer, supTimer]) if (typeof t.unref === 'function') t.unref();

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
  clearInterval(hbTimer); clearInterval(supTimer);
  try { heartbeat(); D.setSetting('hb_clean', '1'); } catch {}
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
