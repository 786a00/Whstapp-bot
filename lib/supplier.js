// Client for a supplier that speaks the Dhru Fusion API.
const axios = require('axios'), dns = require('dns').promises, net = require('net');

const isPrivate = ip => net.isIPv6(ip)
  ? /^(::|f[cd]|fe80)/i.test(ip)
  : /^(0|10|127)\.|^169\.254\.|^192\.168\.|^172\.(1[6-9]|2\d|3[01])\./.test(ip);

// Panel users type this URL, so it must never reach the server's own network.
async function endpoint(raw) {
  let u;
  try { u = new URL(String(raw || '').trim()); } catch { throw new Error('Enter a valid API URL, e.g. https://supplier.com'); }
  if (u.protocol !== 'https:') throw new Error('API URL must start with https://');
  const ips = await dns.lookup(u.hostname, { all: true });
  if (!ips.length || ips.some(a => isPrivate(a.address))) throw new Error('This API address is not allowed');
  const path = u.pathname.replace(/\/(api\/index\.php)?\/*$/i, '');
  return `${u.origin}${path}/api/index.php`;
}

const xml = obj => '<PARAMETERS>' + Object.entries(obj)
  .map(([k, v]) => `<${k}>${String(v).replace(/[<>&]/g, '')}</${k}>`).join('') + '</PARAMETERS>';

async function call(cfg, action, params) {
  if (!cfg?.url || !cfg.username || !cfg.key) throw new Error('Supplier API is not connected');
  const body = new URLSearchParams({ username: cfg.username, apiaccesskey: cfg.key, action, requestformat: 'JSON' });
  if (params) body.set('parameters', xml(params));
  const res = await axios.post(await endpoint(cfg.url), body.toString(), {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    timeout: 45000, maxRedirects: 0, maxContentLength: 5 * 1024 * 1024,
  });
  const data = res.data;
  if (data?.ERROR) throw Object.assign(new Error(data.ERROR[0]?.MESSAGE || 'Supplier returned an error'), { rejected: true });
  if (!data?.SUCCESS?.[0]) throw new Error('Unexpected reply from supplier (is this a Dhru Fusion API URL?)');
  return data.SUCCESS[0];
}

async function listServices(cfg) {
  const out = [];
  for (const group of Object.values((await call(cfg, 'imeiservicelist')).LIST || {})) {
    for (const s of Object.values(group.SERVICES || {})) {
      out.push({
        id: String(s.SERVICEID), name: String(s.SERVICENAME || '').slice(0, 120),
        group: String(group.GROUPNAME || '').slice(0, 80), credit: String(s.CREDIT ?? ''), time: String(s.TIME || '').slice(0, 40),
      });
    }
  }
  return out;
}

async function placeOrder(cfg, serviceId, imei) {
  const r = await call(cfg, 'placeimeiorder', { ID: serviceId, IMEI: imei });
  const raw = JSON.stringify(r).slice(0, 800);
  console.log(`[supplier] placeimeiorder service=${serviceId} reply=${raw}`);
  // Without a reference number there is no proof the supplier created an order.
  if (!r.REFERENCEID) throw Object.assign(new Error(`Supplier sent no order reference. Reply: ${raw.slice(0, 300)}`), { raw });
  return { reference: String(r.REFERENCEID), message: String(r.MESSAGE || 'Order received'), raw };
}

async function orderStatus(cfg, reference) {
  return call(cfg, 'getimeiorder', { ID: reference });
}

// Read-only check of a connection: never places an order.
async function testConnection(cfg, reference) {
  const steps = [];
  const step = async (name, fn) => {
    const started = Date.now();
    try { steps.push({ name, ok: true, reply: String(await fn()).slice(0, 800), ms: Date.now() - started }); }
    catch (e) { steps.push({ name, ok: false, reply: String(e.message).slice(0, 300), ms: Date.now() - started }); }
  };
  await step('Login / account', async () => JSON.stringify(await call(cfg, 'accountinfo')));
  await step('Service list', async () => `${(await listServices(cfg)).length} services received`);
  if (reference) await step(`Order ${reference}`, async () => JSON.stringify(await orderStatus(cfg, reference)));
  return steps;
}

// 15 digits must pass the IMEI check digit; anything else is treated as a serial number.
function cleanSerial(raw) {
  const v = String(raw || '').replace(/[\s-]/g, '').toUpperCase();
  if (/^\d{15}$/.test(v)) {
    const sum = [...v].reduce((t, d, i) => { const n = +d * (i % 2 ? 2 : 1); return t + (n > 9 ? n - 9 : n); }, 0);
    return sum % 10 === 0 ? v : null;
  }
  return /^(?=.*[A-Z])[A-Z0-9]{8,20}$/.test(v) ? v : null;
}

module.exports = { testConnection, listServices, placeOrder, orderStatus, cleanSerial, endpoint };
