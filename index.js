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
web.mount(app);
app.listen(config.PORT, () => { console.log(`Panel: http://localhost:${config.PORT}`); sessions.restoreAll(); });
