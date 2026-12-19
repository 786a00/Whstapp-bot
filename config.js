const fs = require('fs');
const path = require('path');
const os = require('os');
require('dotenv').config();

// Data (SQLite DB, WhatsApp logins, settings, manually added models) must live OUTSIDE the app folder,
// because a GitHub redeploy replaces the whole app folder. Default: ~/ikickpro-data (override with DATA_DIR).
function resolveDataDir(envDir = process.env.DATA_DIR, appDir = __dirname) {
  const raw = String(envDir || '').trim() || '~/ikickpro-data';
  const expanded = raw.replace(/^~(?=[\\/]|$)/, os.homedir());
  return path.resolve(appDir, expanded);
}

const appRoot = path.resolve(__dirname);
let DATA_DIR = resolveDataDir();
const LOCAL_DATA = path.join(appRoot, 'data');

// One-time safety: if an old ./data folder exists inside the app and the persistent folder is still empty, copy it over.
try {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.accessSync(DATA_DIR, fs.constants.W_OK);
  if (DATA_DIR !== LOCAL_DATA
    && fs.existsSync(path.join(LOCAL_DATA, 'ikickpro.db'))
    && !fs.existsSync(path.join(DATA_DIR, 'ikickpro.db'))) {
    fs.cpSync(LOCAL_DATA, DATA_DIR, { recursive: true });
    console.log(`Migrated existing data from ${LOCAL_DATA} to ${DATA_DIR}`);
  }
} catch (err) {
  console.error(`WARNING: cannot use persistent folder ${DATA_DIR} (${err.message}). Falling back to ./data - data may be lost on redeploy!`);
  DATA_DIR = LOCAL_DATA;
}
const DATA_DIR_PERSISTENT = DATA_DIR !== appRoot && !DATA_DIR.startsWith(appRoot + path.sep);

// Store currency (prices, orders, panel and bot messages). Binance Pay charges the same amount in USDT.
const CURRENCY_CODE = String(process.env.CURRENCY || 'USD').trim().toUpperCase() || 'USD';
const CURRENCY_SYMBOLS = { USD: '$', USDT: '$', EUR: '\u20ac', GBP: '\u00a3', INR: '\u20b9', PKR: 'Rs ', AED: 'AED ' };
const CURRENCY_SYMBOL = CURRENCY_SYMBOLS[CURRENCY_CODE] ?? CURRENCY_CODE + ' ';
const ZERO_DEC = ['PKR', 'INR'].includes(CURRENCY_CODE);
function money(n) {
  const v = Number(n || 0);
  return CURRENCY_SYMBOL + (ZERO_DEC && Number.isInteger(v) ? String(v) : v.toFixed(2));
}

module.exports = {
  BOT_NAME: process.env.BOT_NAME || 'iKickPro',
  PREFIX: process.env.PREFIX || '.',
  OWNER_NUMBERS: (process.env.OWNER_NUMBERS || '').split(',').map(s => s.trim()).filter(Boolean),
  PORT: +process.env.PORT || 3000,
  MAX_SESSIONS: +process.env.MAX_SESSIONS || 100,
  DATA_DIR,
  DATA_DIR_PERSISTENT,
  CURRENCY_CODE, CURRENCY_SYMBOL, CURRENCY_ZERO_DEC: ZERO_DEC, money,
  resolveDataDir,
  MODE: process.env.MODE || 'public',
  // Public https address of this server, e.g. https://bot.example.com  (needed for payment links / gateway callbacks)
  PUBLIC_URL: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  KEEP_ALIVE: process.env.KEEP_ALIVE === '1' || process.env.KEEP_ALIVE === 'true',
  KEEP_ALIVE_MS: Math.max(60000, (+process.env.KEEP_ALIVE_SEC || 240) * 1000),
  SUPER_USER: process.env.SUPER_USER || 'superadmin',
  SUPER_PASS: process.env.SUPER_PASS || '',
  APP_SECRET: process.env.APP_SECRET || '',
};
