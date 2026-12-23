# BakBak.ai — Multi-Provider Voice Architecture (`VOICE_PROVIDER`)

## Architecture
```text
BakBak.ai Frontend (Provider-Agnostic: 5 Logical Voice Packs)
        │
Common Application APIs (/api/v1/*)
        │
Event / Contact / Campaign / Calling Services
        │
VoiceProvider Factory (src/modules/voice-providers/factory.ts)
        │
Provider Config Resolver (resolveVoiceProviderConfig)
   ├── VOICE_PROVIDER=bolna  ──► Bolna Adapter  (POST /call, GET /executions/:id, normalizeWebhook)
   ├── VOICE_PROVIDER=sarvam ──► Sarvam Adapter (honest fail-closed boundary until telephony docs/creds arrive)
   └── VOICE_PROVIDER=demo   ──► Demo Adapter   (DEMO_SIMULATION, default)
```

## Five Logical Voice Packs (Customer-Facing)
`adult_male` | `adult_female` | `child_male` | `child_female` | `custom`
Mapped strictly server-side via env vars (`BOLNA_VOICE_*` / `SARVAM_VOICE_*`). Unmapped packs fail with `400 ValidationError` — never silently substituted.

## Switching Providers
1. **Bolna:** Set `VOICE_PROVIDER=bolna`, `BOLNA_API_KEY`, `BOLNA_AGENT_ID`, `BOLNA_TELEPHONY_ENABLED=true`, optional `BOLNA_FROM_NUMBER`, `BOLNA_WEBHOOK_SECRET`, and `BOLNA_VOICE_*` mappings. Restart app/worker.
2. **Sarvam:** Set `VOICE_PROVIDER=sarvam`, `SARVAM_API_KEY`, `SARVAM_TELEPHONY_ENABLED=true`, and `SARVAM_VOICE_*` mappings (once Sarvam live telephony adapter is completed from official telephony docs). Restart app/worker.

No frontend, Event, Contact, Campaign, RSVP, or Dashboard code changes are required to switch providers.
