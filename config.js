const path = require('path');
const os = require('os');
require('dotenv').config();

function resolveDataDir(envDir = process.env.DATA_DIR, appDir = __dirname, cwd = process.cwd()) {
  const isEphemeralBuild = /[\\/](?:hbuilds|\.builds)[\\/]/i.test(appDir) || /[\\/](?:hbuilds|\.builds)[\\/]/i.test(cwd);
  const raw = String(envDir || '').trim() || (isEphemeralBuild ? '~/ikickpro-data' : './data');
  const expanded = raw.replace(/^~(?=[\\/]|$)/, os.homedir());
  return path.resolve(appDir, expanded);
}

const appRoot = path.resolve(__dirname);
const DATA_DIR = resolveDataDir();
const DATA_DIR_PERSISTENT = DATA_DIR !== appRoot && !DATA_DIR.startsWith(appRoot + path.sep);

module.exports = {
  BOT_NAME: process.env.BOT_NAME || 'iKickPro',
  PREFIX: process.env.PREFIX || '.',
  OWNER_NUMBERS: (process.env.OWNER_NUMBERS || '').split(',').map(s => s.trim()).filter(Boolean),
  PORT: +process.env.PORT || 3000,
  MAX_SESSIONS: +process.env.MAX_SESSIONS || 100,
  DATA_DIR,
  DATA_DIR_PERSISTENT,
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
