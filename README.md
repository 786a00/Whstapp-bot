# iKickPro v2 — WhatsApp bot + tool-rental store + reseller panel

* **Super admin** rents the panel to **admins** (1 month / 3 months / 6 months / 1 year / any custom plan or custom days).
* Each **admin** links their own WhatsApp (QR or pairing code), adds tools + stock (username:password), sets payment methods.
* **Customers** write `.store` / `.buy 1` on WhatsApp, pay, and the username/password is sent automatically after verification.
* When an admin's subscription ends, their bot stops answering and panel actions are blocked until you extend it.

## Run
```bash
npm install
cp .env.example .env     # set PUBLIC_URL (your https address) and SUPER_PASS
npm start                # panel: http://localhost:3000
```
Login with `SUPER_USER` / `SUPER_PASS` (a random password is printed on first start if you leave it empty).
Needs Node 18+. Install `ffmpeg` for video stickers (Dockerfile does it). Put the server behind HTTPS (Caddy / nginx / Cloudflare) — payment gateways and logins need it.

## Payments
| Method | Verification |
|---|---|
| **JazzCash Hosted Checkout** | Automatic. JazzCash posts a signed response (HMAC-SHA256 `pp_SecureHash`); the server checks signature, order, reference and amount, then delivers. Enter Merchant ID / Password / Integrity Salt in Panel → Payments and put the Return URL + IPN URL shown there into your JazzCash merchant portal. Start in **Sandbox**. |
| **Manual** (Easypaisa, JazzCash, SadaPay, NayaPay, any bank) | Customer pays to your number and sends `.paid ORDER TID`. You get a WhatsApp message + entry in Orders, then `.approve ORDER` (or Approve button). Each TID can be used only once. |

Easypaisa (Easypay) / other gateways: add a file like `lib/jazzcash.js` + a callback route in `lib/web.js` using the docs from your merchant onboarding pack. Delivery is one call: `pay.deliver(orderId)`.

## Customer commands
`.store` · `.buy <no>` · `.paid <order> <TID>` · `.myorders` · `.resend <order>`
Owner: `.approve` `.reject` `.addstock <no> user:pass` plus the group/tools/shop commands (`.menu`).

## Data
Everything is in `data/` (SQLite `ikickpro.db`, WhatsApp logins, settings, `secret.key`). Back it up; keep it private. Gateway secrets and tool passwords are stored in that database in plain text, so protect the server and the folder.
