# BakBak.ai — Local End-to-End Setup & Handover Guide

Follow this guide to run **BakBak.ai** (Next.js App + Voice Bridge + Cloudflare Tunnels + PostgreSQL + Redis) on a new machine and test live AI invitation calls end-to-end.

---

## 1. Prerequisites

Install these on the target machine before starting:

- **Node.js** `>= 22.0.0` and **npm** `>= 10.0.0`
- **PostgreSQL** (local or Supabase/hosted)
- **Redis** (local or Upstash/hosted, default `redis://127.0.0.1:6379`)
- **Cloudflare Tunnel CLI (`cloudflared`)** — required for Exotel webhooks & WebSocket media streaming to reach `localhost`

Verify installations:

```bash
node -v
npm -v
cloudflared --version
```

---

## 2. Clone Repository & Install Dependencies

```bash
git clone <YOUR_GITHUB_REPO_URL>
cd BakBak.ai
npm install
```

---

## 3. Configure `.env.local`

Copy `.env.example` to `.env.local` and fill in your credentials (never commit `.env.local` to GitHub):

```bash
cp .env.example .env.local
```

Key environment variables required in `.env.local`:

### Database & Redis
- `BAKBAK_DATABASE_URL` / `BAKBAK_DB_POOLER_URL` / `DATABASE_URL` — PostgreSQL connection string
- `DATABASE_SCHEMA` — schema name (default `public`, or your custom schema)
- `REDIS_URL` — Redis connection string (e.g. `redis://127.0.0.1:6379`)

### Authentication & Super Admin
- `AUTH_SECRET` — random 32+ character secret
- `AUTH_URL` — public app URL (or `http://localhost:3000` for local-only testing)
- `AUTH_GOOGLE_ID` & `AUTH_GOOGLE_SECRET` — Google OAuth credentials (for normal client login)
- `SUPER_ADMIN_EMAILS` — authorized Super Admin email(s)
- `SUPER_ADMIN_PASSWORD` — Super Admin password (used only on `/super-admin/login`)

### Voice AI & Telephony (Sarvam + Exotel)
- `LLM_PROVIDER=sarvam`
- `STT_PROVIDER=sarvam`
- `TTS_PROVIDER=sarvam`
- `SARVAM_API_KEY` — Sarvam API key
- `VOICE_PROVIDER=exotel`
- `EXOTEL_TELEPHONY_ENABLED=true`
- `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_SID`, `EXOTEL_SUBDOMAIN`, `EXOTEL_CALLER_ID`, `EXOTEL_APP_ID`, `EXOTEL_WEBHOOK_TOKEN`
- `VOICE_BRIDGE_PORT=8787`
- `VOICE_BRIDGE_STREAM_TOKEN` — shared secret for Voice Bridge WebSocket auth

---

## 4. Database Setup

Generate the Prisma Client and apply migrations to PostgreSQL:

```bash
npx prisma generate
npx prisma migrate deploy
```

> **Note:** If you use a custom `DATABASE_SCHEMA` or `.env.local` instead of `.env`, ensure `DATABASE_URL` / `BAKBAK_DATABASE_URL` is exported in your shell before running `npx prisma migrate deploy`.

---

## 5. Start Cloudflare Tunnels (Required for Live Calls)

Exotel needs **two public tunnels**: one HTTPS tunnel for Next.js webhooks (`3000`), and one WSS tunnel for the Voice Bridge WebSocket (`8787`).

Open **Terminal 1** (Next.js App Tunnel):
```bash
cloudflared tunnel --url http://127.0.0.1:3000
```
Copy the generated URL, e.g. `https://example-app.trycloudflare.com`.

Open **Terminal 2** (Voice Bridge Tunnel):
```bash
cloudflared tunnel --url http://127.0.0.1:8787
```
Copy the generated URL, e.g. `https://example-bridge.trycloudflare.com`.

Update `.env.local` with both tunnel URLs (replace `https://` with `wss://` and append `/media` for the Voice Bridge):

```env
NEXT_PUBLIC_APP_URL=https://example-app.trycloudflare.com
AUTH_URL=https://example-app.trycloudflare.com
VOICE_BRIDGE_PUBLIC_URL=wss://example-bridge.trycloudflare.com/media
```

> **Important:**
> - Quick `trycloudflare.com` tunnels generate new URLs every time you restart `cloudflared`. Always update `.env.local` and restart the servers whenever tunnel URLs change.
> - If testing **Google OAuth** over the tunnel URL, add `https://example-app.trycloudflare.com/api/auth/callback/google` to Authorized Redirect URIs in Google Cloud Console.

### 5B. Configure Exotel Dashboard (WSS URL & Webhook)

Log in to the **Exotel Dashboard** (`my.exotel.com`) and update your Call Flow / App (`EXOTEL_APP_ID`):

1. Open **App Bazaar → Installed Apps / Call Flows** and edit the flow matching your `EXOTEL_APP_ID`.
2. In the **Voicebot / Stream** applet, paste your Voice Bridge WebSocket URL (including `/media` and `token` if configured in your flow):
   ```text
   wss://example-bridge.trycloudflare.com/media
   ```
   *(If your Exotel applet uses a query token for auth, pass `?token=<YOUR_VOICE_BRIDGE_STREAM_TOKEN>` or let the dynamic endpoint/headers handle it as configured in your Exotel flow.)*
3. In the **Status Callback / Passthru** URL (if configured in your Exotel flow), point it to your Next.js tunnel:
   ```text
   https://example-app.trycloudflare.com/api/v1/webhooks/exotel/status?token=<YOUR_EXOTEL_WEBHOOK_TOKEN>
   ```
4. **Save** the Exotel flow. Remember to update the `wss://...` URL on Exotel whenever your `cloudflared` tunnel URL changes.

---

## 6. Build & Start Both Services

Open **Terminal 3** — Start the Voice Bridge (port `8787`):
```bash
npm run voice-bridge
```

Open **Terminal 4** — Build and start Next.js (port `3000`):
```bash
npm run build
npm run start
```

*(For development with hot reload, you can use `npm run dev` instead of `npm run build && npm run start`.)*

---

## 7. Verify Everything Is Healthy

Check both local health endpoints before placing a test call:

- **Next.js App:** `http://127.0.0.1:3000/api/v1/health` → expected HTTP `200`
- **Voice Bridge:** `http://127.0.0.1:8787/health` → expected HTTP `200` (`"ok": true`)

You can also verify the public tunnel URL in a browser:
- `https://example-app.trycloudflare.com/api/v1/health`

---

## 8. How to Test End-to-End

### Option A: Super Admin Free Test Environment (Zero Credits Required)
1. Open `/super-admin/login` and sign in with `SUPER_ADMIN_EMAILS` & `SUPER_ADMIN_PASSWORD`.
2. Open **Settings → Open Free Test Environment** (or go directly to `/super-admin/test-environment`).
3. Create or select a test event (fill Event Title, Category, Organizer Name, Date/Time, Venue, Theme, Voice).
4. Add a test guest (`Name` + `+91XXXXXXXXXX`) and click **Trigger Test Call**.
5. Answer the phone call, speak naturally, and check **Recent Test Call Results & Transcripts** to verify RSVP & transcript extraction.

### Option B: Normal Client Trial Flow (5 Free Credits)
1. Open `/signup.html` or `/signin.html` and sign in with a normal client account (Email/Password or Google OAuth).
2. New organizations automatically receive **5 Free Trial Credits** (no ₹300 top-up needed for the first 5 individual test calls; bulk campaigns require ₹300 minimum top-up).
3. Create an event → add a test guest → pick a voice → save invitation → go to **Test call** → place 1 isolated test call.
4. Check **Results** (Guest Name, Number of Attendees, RSVP Status) and **Billing** (Trial Wallet credit deduction & Billing Breakdown).

---

## 9. Troubleshooting

| Issue | Fix |
| :--- | :--- |
| **Exotel call connects but no AI voice / immediate disconnect** | Check `VOICE_BRIDGE_PUBLIC_URL` in `.env.local` matches Terminal 2's `wss://.../media` URL and `npm run voice-bridge` is running on port `8787`. |
| **Webhooks / RSVP not updating after call** | Check `NEXT_PUBLIC_APP_URL` in `.env.local` matches Terminal 1's `https://...` URL and `EXOTEL_WEBHOOK_TOKEN` matches. |
| **Google OAuth redirect mismatch** | Access the app on `http://localhost:3000` (if `AUTH_URL=http://localhost:3000`) or register the tunnel callback URL in Google Cloud Console. |
| **`Cannot find module './xxxx.js'` after rebuilding** | Stop `npm run start`, delete `.next`, run `npm run build`, then start again. |
| **Port `8787` or `3000` already in use** | Stop the conflicting process or change `VOICE_BRIDGE_PORT` in `.env.local` and point `cloudflared` to the new port. |
