const fs = require('fs');
const path = require('path');
const os = require('os');
require('dotenv').config();

function isInsideDir(target, parent) {
  const t = path.resolve(target);
  const p = path.resolve(parent);
  return t === p || t.startsWith(p + path.sep);
}

function canWriteDir(dir) {
  try {
    fs.accessSync(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveDataDir(envDir = process.env.DATA_DIR, appDir = __dirname, cwd = process.cwd(), platform = process.platform, homeDir = os.homedir()) {
  const appResolved = path.resolve(appDir);
  const isEphemeralBuild = /[\\/](?:hbuilds|\.builds|releases|tmp)[\\/]/i.test(appResolved) || /[\\/](?:hbuilds|\.builds|releases|tmp)[\\/]/i.test(cwd);
  const homeOutsideApp = !!homeDir && !isInsideDir(homeDir, appResolved) && canWriteDir(homeDir);
  const preferExternal = (platform !== 'win32' || isEphemeralBuild) && homeOutsideApp;

  const raw = String(envDir || '').trim();
  if (raw) {
    const expanded = raw.replace(/^~(?=[\\/]|$)/, homeDir || '');
    const resolved = path.resolve(appResolved, expanded);
    if (isInsideDir(resolved, appResolved) && preferExternal && (raw === './data' || raw === 'data' || isEphemeralBuild)) {
      return path.join(homeDir, 'ikickpro-data');
    }
    return resolved;
  }
  return preferExternal ? path.join(homeDir, 'ikickpro-data') : path.join(appResolved, 'data');
}

const appRoot = path.resolve(__dirname);
const DATA_DIR = resolveDataDir();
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
