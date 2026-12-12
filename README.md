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
Needs Node 20+. Install `ffmpeg` for video stickers (Dockerfile does it). Put the server behind HTTPS (Caddy / nginx / Cloudflare) — payment gateways and logins need it.

## Hostinger shared/business hosting

This app needs a continuously running Node process and persistent disk storage. It will not stay linked if the hosting platform sleeps/restarts the app or if `data/` is reset after every deploy.

1. Create a Hostinger Node.js application with Node 20 or newer.
2. Set the startup command to `npm start` and the app port to the value Hostinger provides through `PORT`.
3. Set `DATA_DIR` to a persistent mounted directory (for example `/home/<account>/<app>/data`). Do not leave it as `./data` if deploys replace that folder.
4. Run exactly one Node application instance. Start it once and do not start a second copy for the same WhatsApp account; that creates a `440 Session replaced` conflict.
5. Use the health check URL `<public-url>/healthz` and readiness URL `<public-url>/readyz`.

If WhatsApp shows `440`, make sure no other bot copy is running and no old deployment is still active, then click **Reconnect** in the panel. If it shows `401`, unlink it and link again from the panel. QR/pairing login credentials are restored automatically after normal server restarts.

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
