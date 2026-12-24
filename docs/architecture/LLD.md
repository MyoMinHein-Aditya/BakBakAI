# BakBak.ai — Low-Level Design (LLD)

- **Status:** Draft (Phase 0 / Architecture Foundation)
- **Author:** Principal System Architect (reporting to Kalpataru, Engineering Lead)
- **Grounding:** Reflects existing files in `src/modules/`, `src/shared/`, `src/infrastructure/`, and `src/config/env.ts`. PRD-dependent details are marked `[UNVERIFIED - Awaiting PRD v1.0]`.

---

## 1. Architectural Layering & Dependency Rule

Every vertical slice follows a strict unidirectional dependency flow:

```text
Next.js Route Handler (src/app/api/v1/**/route.ts)
  ├── Auth & Rate Limit Middleware
  ├── Zod Request Validation (src/shared/validation/validation.ts)
  └── Calls Module Service (src/modules/<domain>/<domain>.service.ts)
        ├── Enforces Business Rules & Authorization
        ├── Calls Domain Repositories (src/modules/<domain>/<domain>.repository.ts) -> Prisma / PG
        ├── Calls Provider Adapters (via Interfaces, e.g. TelephonyAdapter, SpeechAdapter)
        └── Emits / Enqueues Background Jobs (BullMQ via Redis)
```

**Hard Rules:**
1. **Zero business logic in `src/app/api/`**: Route handlers only parse/validate input, resolve auth context, invoke a module service, and format output using `ok()` / `fail()` from `src/shared/api/api-response.ts`.
2. **Service / Repository separation**: Services own domain invariants, cross-module orchestration, and authorization checks; repositories own Prisma queries and data mapping.
3. **Cross-module communication**: Modules communicate through public barrel exports (`src/modules/<name>/index.ts`), never by importing another module's internal repository directly.
4. **Error & Response Contract**: All domain errors extend `AppError` (`src/shared/errors/errors.ts`). All API responses conform to `ApiResponse<T>` (`src/shared/types/common.ts`).

---

## 2. The 13 Domain Module Boundaries (`src/modules/`)

| # | Module | Primary Responsibility | Owned Data / Concepts (PG) | Key Collaborators |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `auth` | Session management, token/cookie verification `[UNVERIFIED - Awaiting PRD v1.0]` | Sessions, AuthAccounts | `users`, Redis |
| 2 | `users` | Host profile management, account preferences, quotas `[UNVERIFIED - Awaiting PRD v1.0]` | Users | `auth`, `events` |
| 3 | `events` | Event lifecycle (draft, active, completed, archived), event metadata | Events | `users`, `guests`, `campaigns`, `rsvps` |
| 4 | `guests` | Guest list CRUD, CSV/XLSX import, phone normalization (E.164), deduplication | Guests | `events`, `compliance`, `rsvps` |
| 5 | `voices` | Voice profile selection, Sarvam speaker/language config, script templates, preview audio | VoiceProfiles, VoiceConsents | `ai-speech`, Object Storage |
| 6 | `campaigns` | Campaign configuration, scheduling, audience filtering, launch/pause/cancel orchestration | Campaigns | `events`, `guests`, `voices`, `calls`, `compliance` |
| 7 | `calls` | Individual outbound call state machine (`CallStatus`), retry tracking | CallJobs, CallAttempts | `campaigns`, `telephony`, `ai-speech`, `rsvps` |
| 8 | `telephony` | Provider-agnostic `TelephonyAdapter` interface + Exotel implementation (proposed) | Provider mappings | `calls`, `webhooks` |
| 9 | `ai-speech` | Provider-agnostic `SpeechAdapter` interface + Sarvam AI (Bulbul TTS, Saaras STT) + RSVP extraction | Transcripts | `voices`, `calls`, `rsvps` |
| 10 | `rsvps` | Guest RSVP state (`RsvpStatus`), headcount, manual review for `UNCLEAR` | Rsvps | `events`, `guests`, `calls` |
| 11 | `reports` | Aggregated event/campaign analytics, async CSV/XLSX `ExportJob` | ExportJobs | `events`, `campaigns`, `calls`, `rsvps` |
| 12 | `webhooks` | Fast-ack ingestion, origin/signature verification, idempotency deduplication, async dispatch | WebhookEvents | `telephony`, `calls`, BullMQ |
| 13 | `compliance` | Opt-out registry, calling-window time-of-day enforcement, consent/audit logging | OptOuts, AuditLogs | `guests`, `campaigns`, `calls` |

---

## 3. Provider Adapter Interfaces

### `TelephonyAdapter` (`src/modules/telephony/`)
Isolates all telephony vendor specifics (Exotel proposed; swappable).

```typescript
export interface OutboundCallRequest {
  callId: string;
  toPhoneE164: string;
  fromCallerId: string;
  webhookUrl: string;
  audioUrl?: string;
  metadata?: Record<string, string>;
}

export interface OutboundCallResult {
  providerCallSid: string;
  acceptedAt: Date;
  rawStatus: string;
}

export interface NormalizedTelephonyEvent {
  providerEventId: string;
  providerCallSid: string;
  callId?: string;
  status: CallStatus;
  durationSeconds?: number;
  recordingUrl?: string;
  occurredAt: Date;
  rawPayload: unknown;
}

export interface TelephonyAdapter {
  readonly providerName: string;
  initiateCall(input: OutboundCallRequest): Promise<OutboundCallResult>;
  cancelCall(providerCallSid: string): Promise<void>;
  verifyWebhookRequest(rawBody: string, headers: Record<string, string | undefined>): boolean;
  parseWebhookEvent(payload: unknown): NormalizedTelephonyEvent;
}
```

### `SpeechAdapter` (`src/modules/ai-speech/`)
Isolates Sarvam AI (Bulbul TTS, Saaras STT) and NLU intent extraction. Designed around **batch/turn-based HTTP** by default; real-time bidirectional streaming is **not assumed** until validated against both Exotel and Sarvam.

```typescript
export interface SpeechAdapter {
  readonly providerName: string;
  synthesizeSpeech(input: { text: string; languageCode: string; speakerId: string }): Promise<{ audioBuffer: Buffer; mimeType: string }>;
  transcribeAudio(input: { audioUrlOrBuffer: string | Buffer; languageCodeHint?: string }): Promise<{ transcript: string; detectedLanguage?: string }>;
  extractRsvpIntent(input: { transcript: string; eventContext?: { title: string; dateIso: string } }): Promise<{ rsvpStatus: RsvpStatus; confidence: number }>;
}
```
