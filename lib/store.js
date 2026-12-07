// Per-user settings, saved as JSON next to that user's WhatsApp login.
const fs = require('fs'), path = require('path');
const config = require('../config');
const cache = new Map();
const defaults = () => ({
  prefix: config.PREFIX, mode: config.MODE,
  antilink: {}, welcome: {},
  autoreply: { on: false, rules: [] },
  prices: '', shop: '', repairs: [],
});
const dir = id => path.join(config.DATA_DIR, 'sessions', id);
const file = id => path.join(dir(id), 'settings.json');
function load(id) {
  if (cache.has(id)) return cache.get(id);
  let d = defaults();
  try { d = { ...d, ...JSON.parse(fs.readFileSync(file(id), 'utf8')) }; } catch {}
  cache.set(id, d);
  return d;
}
function save(id) {
  const d = cache.get(id); if (!d) return;
  fs.mkdirSync(dir(id), { recursive: true });
  fs.writeFileSync(file(id), JSON.stringify(d, null, 2));
}
function remove(id) { cache.delete(id); fs.rmSync(dir(id), { recursive: true, force: true }); }
module.exports = { load, save, remove, dir };
