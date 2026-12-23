# BakBak.ai — Bolna Demo Readiness Report

- **Status:** **Implemented (Mock-Tested) — Pending Live Credentials & Docker DB**
- **Official API Verified:** `POST https://api.bolna.ai/call` (`Authorization: Bearer <BOLNA_API_KEY>`, `{ agent_id, recipient_phone_number, from_phone_number?, user_data, agent_data? }`) and execution webhook payload (`execution_id`, `status`, `conversation_duration`, `transcript`, `telephony_data.recording_url`).
- **Implemented Files:** `src/modules/voice-providers/bolna.adapter.ts`, `src/app/api/v1/webhooks/bolna/route.ts`, `tests/voice-providers.test.ts`.
- **Remaining Prerequisites for Live Bolna Demo Call:**
  1. Start Docker Desktop (`bakbak-postgres` on `:5433`, `bakbak-redis` on `:6379`).
  2. Configure `VOICE_PROVIDER=bolna`, `BOLNA_API_KEY`, `BOLNA_AGENT_ID`, `BOLNA_TELEPHONY_ENABLED=true`, `BOLNA_WEBHOOK_SECRET`, and verified Bolna `BOLNA_VOICE_*` IDs in `.env.local`.
  3. Expose `/api/v1/webhooks/bolna` via public HTTPS tunnel (e.g., `ngrok`/`cloudflared`) and register in Bolna agent dashboard.
  4. Verify Bolna account credits and run a **1-number controlled test call** before calling any guest list.
