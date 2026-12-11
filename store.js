// Per-user settings, saved as JSON next to that user's WhatsApp login.
const fs = require('fs'), path = require('path');
const config = require('../config');
const D = require('./db');
const cache = new Map();

const DEFAULT_GUARD_KEYWORDS = ['imei', 'patch', 'plugin', 'plug-in'];

const defaults = () => ({
  prefix: config.PREFIX,
  mode: config.MODE,
  react: '✅',
  menuStyle: 'app',
  disabled: [],
  guard: {
    enabled: true,
    links: true,
    keywords: [...DEFAULT_GUARD_KEYWORDS],
    exempt: {},
  },
  antilink: {},
  welcome: {},
  autoreply: { on: false, rules: [] },
  prices: '',
  shop: '',
  repairs: [],
});

const dir = id => path.join(config.DATA_DIR, 'sessions', id);
const file = id => path.join(dir(id), 'settings.json');

function load(id) {
  if (cache.has(id)) return cache.get(id);
  const base = defaults();
  let parsed = {};
  try { parsed = JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch {}
  const d = {
    ...base,
    ...parsed,
    disabled: Array.isArray(parsed.disabled) ? parsed.disabled : base.disabled,
    guard: {
      ...base.guard,
      ...(parsed.guard && typeof parsed.guard === 'object' ? parsed.guard : {}),
      keywords: Array.isArray(parsed.guard?.keywords) ? parsed.guard.keywords : base.guard.keywords,
      exempt: (parsed.guard?.exempt && typeof parsed.guard.exempt === 'object') ? parsed.guard.exempt : {},
    },
    autoreply: {
      ...base.autoreply,
      ...(parsed.autoreply && typeof parsed.autoreply === 'object' ? parsed.autoreply : {}),
      rules: Array.isArray(parsed.autoreply?.rules) ? parsed.autoreply.rules : [],
    },
  };
  cache.set(id, d);
  return d;
}

function save(id) {
  const d = cache.get(id); if (!d) return;
  fs.mkdirSync(dir(id), { recursive: true });
  fs.writeFileSync(file(id), JSON.stringify(d, null, 2));
}

function removeAuth(id) {
  D.clearAuth(id);
  fs.rmSync(path.join(dir(id), 'auth'), { recursive: true, force: true });
}

function remove(id) {
  D.clearAuth(id);
  cache.delete(id);
  fs.rmSync(dir(id), { recursive: true, force: true });
}

module.exports = { load, save, removeAuth, remove, dir, DEFAULT_GUARD_KEYWORDS };
