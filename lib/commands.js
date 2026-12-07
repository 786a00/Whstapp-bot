const fs = require('fs'), path = require('path');
const registry = [];
// cmd({ name, alias, category, desc, owner, group, admin, botAdmin, run(ctx) })
function cmd(def) { registry.push({ alias: [], category: 'general', desc: '', ...def }); }
function find(n) { return registry.find(c => c.name === n || c.alias.includes(n)); }
function loadPlugins() {
  const dir = path.join(__dirname, '..', 'plugins');
  for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.js'))) require(path.join(dir, f));
  return registry.length;
}
module.exports = { cmd, registry, find, loadPlugins };
