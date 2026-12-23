# BakBak.ai — Verified Bolna Configuration

**Verified on:** 2026-12-23 (against official Bolna docs + read-only live probes `GET /user/me`, `GET /v2/agent/all`, `GET /me/voices`)

## Live Account Facts
- Endpoint auth: `Bearer BOLNA_API_KEY` — **VERIFIED (`200 OK`)**
- Account concurrency limit: **`max: 2`** (`current: 0`) — cap campaign dispatch concurrency to `2`
- Wallet balance at probe time: `337.579`

## Requested vs Verified Configuration

| Setting | Requested | Verified on Live Bolna | Active Backend Default | Status |
|---|---|---|---|---|
| LLM | "Sarvam 10B Chat" | Official Bolna ID is **`sarvam-105b-conversations`** (Sarvam 105B Chat); no `sarvam-10b` exists | `BOLNA_LLM_PROVIDER=sarvam`, `BOLNA_LLM_MODEL=sarvam-105b-conversations` | **APPROVED** (2026-12-23) |
| TTS Model | `Bulbul 4V Flash` | Live `GET /me/voices` lists **only `bulbul:v3` and `bulbul:v2`** (187 Sarvam rows) | `BOLNA_TTS_MODEL=bulbul:v3` | **APPROVED** (2026-12-23) |
| STT Model | `Saaras v4` | Accepted live on `POST /v2/agent` (`201 Created`) | `BOLNA_STT_PROVIDER=sarvam`, `BOLNA_STT_MODEL=saaras:v4` | **VERIFIED** (2026-12-23) |
| Telephony | "InGen" | Not listed in Bolna docs or account agents; existing agents use **`plivo`** | `BOLNA_TELEPHONY_PROVIDER=plivo` | **APPROVED** (2026-12-23) |

## Live API Smoke Test (2026-12-23 — Zero Calls Placed)
- `POST https://api.bolna.ai/v2/agent` with `{ plivo, sarvam/saaras:v4, sarvam/sarvam-105b-conversations, sarvam/bulbul:v3/shubh }` → **`201 Created`** (`agent_id: 7288a7e4-7350-448e-8eb7-6ec35244b096`)
- `DELETE https://api.bolna.ai/v2/agent/7288a7e4-7350-448e-8eb7-6ec35244b096` → **`200 OK`** (account cleaned up immediately)

## Verified Logical Voice Catalog (`bulbul:v3`, `hi-IN` / `en-IN` / `mr-IN`)

| Logical ID | Customer Label | Verified Bolna Voice ID | Model | Available |
|---|---|---|---|---|
| `male_1` | Male Voice 1 | `shubh` (Shubh) | `bulbul:v3` | YES |
| `male_2` | Male Voice 2 | `amit` (Amit) | `bulbul:v3` | YES |
| `female_1` | Female Voice 1 | `ritu` (Ritu) | `bulbul:v3` | YES |
| `female_2` | Female Voice 2 | `ishita` (Ishita) | `bulbul:v3` | YES |
| `child_male` | Children's Male Voice | — | — | **NO** (no genuine child voice in `/me/voices`) |
| `child_female` | Children's Female Voice | — | — | **NO** (no genuine child voice in `/me/voices`) |
| `custom` | Custom Voice | — | — | **NO** (voice cloning not enabled on account) |

*(Legacy aliases `adult_male` → `male_1` and `adult_female` → `female_1` are supported server-side for backward compatibility.)*
