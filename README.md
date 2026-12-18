# iKickPro v2 — Multi-User WhatsApp Bot + Store + Reseller Panel

* **Super admin** manages users, resellers, live traffic/history, and global signup settings.
* **Customers ("Create Account") & Resellers** each receive their own isolated Control Panel, isolated WhatsApp connection (QR or Pairing Code), 77 commands, Auto-Guard, and store.

## Run
```bash
npm install
cp .env.example .env     # set PUBLIC_URL, SUPER_PASS, DATA_DIR
npm start                # panel: http://localhost:3000
```
Select **Node 22+** (recommended for zero-compile built-in `node:sqlite`, zero native C++ build errors). Install `ffmpeg` for video stickers (Dockerfile includes it).

## Hostinger Business Web Hosting (Without VPS) Setup
1. **Select Node.js 22.x** in Hostinger Node App settings (`better-sqlite3` is optional on Node 22+ because built-in `node:sqlite` handles storage).
2. **Set Persistent `DATA_DIR`:** Add `DATA_DIR=~/ikickpro-data` (and `KEEP_ALIVE=1`, `PUBLIC_URL=https://yourdomain.com`) in Hostinger Environment Variables / `.env`. Notice `config.js` also automatically switches `./data` to `~/ikickpro-data` when running inside `hbuilds` so redeploys never wipe SQLite DB or WhatsApp logins!
3. **1-Minute Keep-Alive Cron (Avoid HTTP Idle Sleep):**
   - Go to **hPanel → Cron Jobs → Type: Custom → Every 1 minute (`* * * * *`)**:
     ```sh
     /usr/bin/curl -fsS https://yourdomain.com/health >/dev/null 2>&1
     ```
   - Also point an external uptime monitor (like UptimeRobot / cron-job.org every 1–5 min) at `https://yourdomain.com/health`.
   - **NEVER** run `node index.js` inside a Cron Job (causes `440 Connection Replaced`, `SQLITE_BUSY`, and 30-min kills).
4. **Honest Shared-Hosting Caveat:** Keeping `DATA_DIR` outside `hbuilds` + 1-min `/health` cron prevents data wipes and minimizes HTTP-idle sleep without buying a VPS. A deploy or host restart necessarily drops the live socket briefly; saved credentials reconnect automatically. If old/new deploy processes overlap, WhatsApp may return `440`; the bot now retries every 60 seconds instead of permanently pausing. For zero-gap 24/7 SLA, use a deployment strategy with socket handoff or a KVM VPS with PM2/Docker (`restart: unless-stopped`), and ensure only one active bot process per account.

## International & Binance Pay Setup
- Default display currency is `USD` (`$`), configurable via `CURRENCY` (`USD`, `USDT`, `EUR`, `GBP`, `INR`, `PKR`, `AED`).
- Enable **Binance Pay (Automatic API Verification)** inside **Payments** using your Binance Merchant API Key (Certificate SN) & Secret Key, choose checkout currency (`USDT` / `USDC` / `BNB` / `ETH` / `BTC` / `FDUSD`), click **Test Binance API**, and save.
- Customers run `.buy <id>` in WhatsApp DM to receive a Binance Pay checkout link; orders are verified automatically every 20 seconds via signed Binance Order Query API (or immediately on webhook `/pay/webhook/binance` or `.verify <orderId>`), and credentials auto-deliver once `PAID`.

## Commands & Guard
`.menu` · `.store` · `.buy` · `.verify` · `.kick` · `.kickall` · `.group` · `.admin` · `.update` · `.guard` · `.badword` · `.rules`

## International Mobile Catalog
The app automatically seeds a global catalog of common 2018-to-current models across the listed international brands when the server starts. Entries appear in **Learning Hub** for every user and reseller. Model codes and region-specific CPU variants can be completed or corrected from the panel or WhatsApp add command. FRP guidance covers legitimate Google account recovery and authorized manufacturer service only; model-specific third-party tool support is marked **NOT VERIFIED** unless confirmed from the vendor's current official support material.

Add your own searchable record from WhatsApp with `.addmodel Infinix | Hot 9 | X680 | MediaTek MT6762A`; method/notes are optional. Search using `.find Hot 9`, `.find X680`, `.find MT6762A`, or use the Learning Hub search field in the web panel. The panel's single-model and multi-box forms also allow saving records without a method.

The Learning Hub has separate **Models** and **Tools** tabs. UMT Pro, CM2 (Infinity), Hydra Tool, Z3X, EFT Pro, Miracle, and SP Flash Tool are preloaded as global tool names; add more in **Tools**, then open **Tool support** on a model to record verified IMEI, Network, Demo, FRP, and Baseband capabilities, notes, and an optional file/reference URL. These checkboxes are support-record metadata, not operation instructions.
