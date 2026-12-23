# BakBak.ai — Sarvam Readiness Report

- **Status:** **Pending Credentials & Verified Outbound Telephony Documentation**
- **Implemented Boundary:** `src/modules/voice-providers/sarvam.adapter.ts` implements the unified `VoiceProvider` contract, validates `SARVAM_API_KEY`, `SARVAM_TELEPHONY_ENABLED=true`, and `SARVAM_VOICE_*` mappings, and fails closed with `ServiceUnavailableError` rather than inventing unverified endpoints or voice IDs.
- **Required Before Enabling `VOICE_PROVIDER=sarvam`:**
  1. Company-issued `SARVAM_API_KEY` and approved telephony partner/credentials (e.g., Exotel KYC/DLT or Sarvam native telephony).
  2. Verified official voice IDs for each of the 5 logical voice packs (`adult_male`, `adult_female`, `child_male`, `child_female`, `custom` — plus consent/authorization rules for custom cloning).
  3. Verified outbound call & webhook payload specs to replace the fail-closed stubs in `sarvam.adapter.ts`.
