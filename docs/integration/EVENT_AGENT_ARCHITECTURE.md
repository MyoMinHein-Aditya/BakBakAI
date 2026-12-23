# BakBak.ai — Event-Based AI Agent Architecture

**Core Rule:** `One Event = One AI Voice Agent`

## Data Mapping
`User → Event → EventAgent (1:1) → Provider Agent ID`

- Table: `event_agents` (migration `20261223091500_add_event_agents`)
- Constraints: `@@unique([eventId])`, `@@unique([provider, providerAgentId])`, `@@index([userId, status])`
- States: `PENDING → PROVISIONING → PROVISIONED | FAILED`

## Lifecycle
1. `POST /api/v1/events` creates the `Event` row in PostgreSQL, then calls `provisionOrSyncEventAgent()`.
   - If the active provider supports `createAgent()`, a dedicated provider agent is created with `agent_name = event.title`, the event's `scriptTemplate`, `languageCode`, and logical `voicePack`.
   - If provider creation fails, the event is **still saved** and `event_agents.status` is set to `FAILED` with `lastError` — never falsely marked provisioned and never crashing event creation with HTTP 500.
2. `PATCH /api/v1/events/[eventId]` re-syncs the dedicated agent whenever `title`, `scriptTemplate`, or `languageCode` changes.
3. `POST /api/v1/events/[eventId]/agent/provision` provides a safe, idempotent retry/update endpoint (accepts optional `{ voicePack }`).
4. `toPublicEventAgentStatus()` strips `provider` and `providerAgentId` before returning to the browser so customers only see `{ status, ready, voicePack, languageCode, agentName, lastError, provisionedAt }`.
