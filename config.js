const path = require('path');
const os = require('os');
require('dotenv').config();
module.exports = {
  BOT_NAME: process.env.BOT_NAME || 'iKickPro',
  PREFIX: process.env.PREFIX || '.',
  OWNER_NUMBERS: (process.env.OWNER_NUMBERS || '').split(',').map(s => s.trim()).filter(Boolean),
  PORT: +process.env.PORT || 3000,
  MAX_SESSIONS: +process.env.MAX_SESSIONS || 100,
  // DATA_DIR may start with ~ (home folder), e.g. ~/ikickpro-data
  DATA_DIR: path.resolve((process.env.DATA_DIR || './data').replace(/^~(?=\/|$)/, os.homedir())),
  MODE: process.env.MODE || 'public',
  // Public https address of this server, e.g. https://bot.example.com  (needed for payment links / gateway callbacks)
  PUBLIC_URL: (process.env.PUBLIC_URL || '').replace(/\/$/, ''),
  SUPER_USER: process.env.SUPER_USER || 'superadmin',
  SUPER_PASS: process.env.SUPER_PASS || '',
  APP_SECRET: process.env.APP_SECRET || '',
};
