# BakBak.ai — Provider Integration Architecture

## Active Provider Selection
Controlled exclusively via server-side environment variable `VOICE_PROVIDER`:
- `bolna` — `src/modules/voice-providers/bolna.adapter.ts`
  - `POST /v2/agent` — create dedicated per-event agent
  - `PUT /v2/agent/{agent_id}` — update agent prompt/voice/language
  - `POST /call` — initiate outbound call (`agent_id`, `recipient_phone_number`, `from_phone_number`, `user_data`)
  - `GET /executions/{execution_id}` — fetch call status, duration, transcript, recording URL
  - **Fail-closed safety:** `BOLNA_AGENT_ID` is optional; `createCall()` rejects if `BOLNA_TELEPHONY_ENABLED !== "true"` or if neither `providerAgentId` nor fallback `agentId` is present.
- `sarvam` — `src/modules/voice-providers/sarvam.adapter.ts`
  - Honest fail-closed boundary pending verified Sarvam direct telephony API docs & credentials.
- `demo` — `src/modules/voice-providers/demo.voice-provider.ts`
  - Local simulation adapter with deterministic `demo-agent-{eventId}` provisioning.

## Voice Pack Abstraction
Customers see ONLY 5 logical options via `GET /api/v1/voice-packs`:
1. `adult_male` — Adult Male
2. `adult_female` — Adult Female
3. `child_male` — Child Male
4. `child_female` — Child Female
5. `custom` — Custom Voice

Provider names, raw model IDs, API keys, and external voice IDs are never sent to the frontend.

## Remaining Live Provider Blockers (Honest Status)
- **Live Bolna outbound calls NOT executed** in this verification pass (no paid credits consumed; `BOLNA_FROM_NUMBER`, `BOLNA_WEBHOOK_SECRET`, and `BOLNA_VOICE_*` are currently empty in `.env.local`).
- **Sarvam direct telephony** remains unverified and intentionally fails closed.
