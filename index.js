const express = require('express');
const path = require('path');
const config = require('./config');
const D = require('./lib/db');
const sessions = require('./lib/session');
const web = require('./lib/web');
const { loadPlugins } = require('./lib/commands');

D.ensureSuper();
console.log(`${config.BOT_NAME}: ${loadPlugins()} commands loaded`);
const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(express.json({ limit: '200kb' }));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));   // JazzCash posts form data
app.use((req, res, next) => { res.setHeader('X-Frame-Options', 'DENY'); res.setHeader('X-Content-Type-Options', 'nosniff'); next(); });
app.use(express.static(path.join(__dirname, 'public')));
app.get('/healthz', (req, res) => res.status(200).json({
  ok: true,
  uptime: Math.round(process.uptime()),
  sessions: sessions.count(),
}));
app.get('/readyz', (req, res) => {
  try {
    D.db.prepare('SELECT 1').get();
    res.status(200).json({ ok: true });
  } catch (err) {
    res.status(503).json({ ok: false, error: 'data store unavailable' });
  }
});
web.mount(app);
process.on('unhandledRejection', err => console.error('Unhandled rejection:', err));
process.on('uncaughtException', err => console.error('Uncaught exception:', err));

const server = app.listen(config.PORT, () => {
  console.log(`Panel: http://localhost:${config.PORT}`);
  console.log(`Persistent data directory: ${config.DATA_DIR}`);
  sessions.restoreAll();
});

function shutdown(sig) {
  console.log(`\n${sig}: shutting down cleanly…`);
  sessions.stopAll();
  server.close(() => {
    try { D.db.close(); } catch {}
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
