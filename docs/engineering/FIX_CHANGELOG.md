# BakBak.ai — Fix Changelog

## 2026-12-23 (`feat/integration` local changes)
1. **Multi-Provider Environment Config (`src/config/env.ts`, `.env.example`):**
   - Added `VOICE_PROVIDER` (`bolna | sarvam | demo`, default `"demo"`).
   - Added optional server-only `BOLNA_*` and `SARVAM_*` credentials, `*_TELEPHONY_ENABLED` flags, and 5 voice-pack env mappings (`ADULT_MALE`, `ADULT_FEMALE`, `CHILD_MALE`, `CHILD_FEMALE`, `CUSTOM`).
   - Made `SARVAM_API_KEY` optional so Bolna-only environments do not require a fake Sarvam key.
2. **Voice Provider Abstraction (`src/modules/voice-providers/*`):**
   - Added `VoiceProvider` interface, 5 logical `VOICE_PACKS`, `interpolateScriptTemplate()`, `resolveVoiceProviderConfig()`, `resolveProviderVoiceId()`, `validateProviderModel()`, `createBolnaVoiceProvider()`, `createSarvamVoiceProvider()`, `createDemoVoiceProvider()`, and `createVoiceProvider()`.
3. **Bolna Webhook Route (`src/app/api/v1/webhooks/bolna/route.ts`):**
   - Added fast-ack route using Bolna `normalizeWebhook()` (fail-closed in production without `BOLNA_WEBHOOK_SECRET`), `WebhookEvent` deduplication, and monotonic `CallStatus` updates.
4. **Event-Scoped Dashboard Summary (`src/modules/reports/reports.service.ts`, `src/app/api/v1/dashboard/summary/route.ts`):**
   - Added optional `?eventId=` filter so dashboard metrics strictly isolate per event.
5. **Tests (`tests/voice-providers.test.ts`):**
   - Added 9 unit tests covering template interpolation, provider factory switching, Bolna `POST /call` mapping, Bolna webhook normalization & auth, Sarvam honest fail-closed error, voice-pack & model validation, and event-scoped dashboard summary.
