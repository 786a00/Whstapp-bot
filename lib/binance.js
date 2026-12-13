// Binance Pay (Merchant API) client: create checkout orders and verify payments by polling the order status.
// Docs: https://developers.binance.com/docs/binance-pay/api-order-create-v2
const crypto = require('crypto');

const BASE = (process.env.BINANCE_PAY_BASE || 'https://bpay.binanceapi.com').replace(/\/$/, '');

function makeNonce() {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
  const rnd = crypto.randomBytes(32);
  let s = '';
  for (let i = 0; i < 32; i++) s += abc[rnd[i] % abc.length];
  return s;
}

// HMAC-SHA512 of "timestamp\nnonce\nbody\n", upper-case hex (Binance Pay signing rule).
function sign(secret, timestamp, nonce, body) {
  return crypto.createHmac('sha512', String(secret)).update(`${timestamp}\n${nonce}\n${body}\n`).digest('hex').toUpperCase();
}

async function call(cfg, apiPath, payload, timeoutMs = 15000) {
  if (!cfg?.apiKey || !cfg?.apiSecret) throw new Error('Binance Pay API key / secret not configured');
  const body = JSON.stringify(payload || {});
  const timestamp = Date.now();
  const nonce = makeNonce();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  let res, text;
  try {
    res = await globalThis.fetch(BASE + apiPath, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'BinancePay-Timestamp': String(timestamp),
        'BinancePay-Nonce': nonce,
        'BinancePay-Certificate-SN': String(cfg.apiKey).trim(),
        'BinancePay-Signature': sign(String(cfg.apiSecret).trim(), timestamp, nonce, body),
      },
      body,
      signal: ctl.signal,
    });
    text = await res.text();
  } catch (e) {
    throw new Error(e?.name === 'AbortError' ? 'Binance Pay request timed out' : `Binance Pay network error: ${e?.message || e}`);
  } finally {
    clearTimeout(timer);
  }
  let json;
  try { json = JSON.parse(text); } catch { throw new Error(`Binance Pay returned an invalid response (HTTP ${res.status})`); }
  if (json.status !== 'SUCCESS' || json.code !== '000000') {
    throw new Error(`Binance Pay error ${json.code || res.status}: ${json.errorMessage || json.status || 'request failed'}`);
  }
  return json.data;
}

const currencyOf = cfg => String(cfg?.currency || 'USDT').toUpperCase();

// Creates a checkout order. `tradeNo` is our own order id (letters/digits, max 32 chars).
async function createOrder(cfg, { tradeNo, amount, goodsName, expireMs = 30 * 60000 }) {
  const orderAmount = Number(Number(amount).toFixed(2));
  if (!(orderAmount > 0)) throw new Error('Invalid order amount');
  const payload = {
    env: { terminalType: 'APP' },
    merchantTradeNo: String(tradeNo),
    orderAmount,
    currency: currencyOf(cfg),
    orderExpireTime: Date.now() + expireMs,
    goods: {
      goodsType: '02',
      goodsCategory: 'Z000',
      referenceGoodsId: String(tradeNo),
      goodsName: String(goodsName || 'Digital product').slice(0, 256),
      goodsDetail: 'Digital product',
    },
  };
  const d = await call(cfg, '/binancepay/openapi/v2/order', payload);
  return {
    prepayId: d.prepayId,
    checkoutUrl: d.checkoutUrl || d.universalUrl || d.deeplink || '',
    universalUrl: d.universalUrl || '',
    deeplink: d.deeplink || '',
    qrcodeLink: d.qrcodeLink || '',
    expireTime: d.expireTime || 0,
  };
}

// Returns { status, currency, orderAmount, transactionId, ... }. status: INITIAL | PENDING | PAID | CANCELED | ERROR | EXPIRED | REFUNDED...
async function queryOrder(cfg, tradeNo) {
  return call(cfg, '/binancepay/openapi/v2/order/query', { merchantTradeNo: String(tradeNo) });
}

// Validates API key + secret (signed request that succeeds for any valid merchant key).
async function testConnection(cfg) {
  const d = await call(cfg, '/binancepay/openapi/certificates', {});
  return { ok: true, certificates: Array.isArray(d) ? d.length : 0 };
}

module.exports = { createOrder, queryOrder, testConnection, sign, makeNonce, currencyOf, BASE };
