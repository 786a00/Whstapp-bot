// JazzCash Hosted Checkout (page redirection) — signing and verification (HMAC-SHA256 pp_SecureHash).
const crypto = require('crypto');
const URLS = {
  sandbox: 'https://sandbox.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/',
  live: 'https://payments.jazzcash.com.pk/CustomerPortal/transactionmanagement/merchantform/',
};
// hash = HMAC_SHA256(key = salt, msg = salt & value1 & value2 ...) over non-empty pp* fields sorted by name
function sign(fields, salt) {
  const keys = Object.keys(fields).filter(k => k.startsWith('pp') && k !== 'pp_SecureHash' && fields[k] !== '' && fields[k] != null).sort();
  const msg = [salt, ...keys.map(k => fields[k])].join('&');
  return crypto.createHmac('sha256', salt).update(msg).digest('hex').toUpperCase();
}
function verify(fields, salt) {
  const a = Buffer.from(String(fields.pp_SecureHash || '').toUpperCase()), b = Buffer.from(sign(fields, salt));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const pkt = ms => new Date(Date.now() + 5 * 3600e3 + ms).toISOString().replace(/\D/g, '').slice(0, 14); // Pakistan time yyyyMMddHHmmss
function checkout(gw, { billRef, txnRef, amountPkr, description, returnUrl }) {
  const f = {
    pp_Version: '1.1', pp_TxnType: '', pp_Language: 'EN', pp_MerchantID: gw.merchantId, pp_SubMerchantID: '',
    pp_Password: gw.password, pp_BankID: '', pp_ProductID: '', pp_TxnRefNo: txnRef, pp_Amount: String(Math.round(amountPkr * 100)),
    pp_TxnCurrency: 'PKR', pp_TxnDateTime: pkt(0), pp_BillReference: billRef,
    pp_Description: String(description || 'Order').replace(/[^A-Za-z0-9 ]/g, '').slice(0, 100) || 'Order',
    pp_TxnExpiryDateTime: pkt(3600e3), pp_ReturnURL: returnUrl,
  };
  f.pp_SecureHash = sign(f, gw.salt);
  return { action: URLS[gw.mode === 'live' ? 'live' : 'sandbox'], fields: f };
}
module.exports = { sign, verify, checkout, URLS };
