# BakBak.ai — Frontend-to-Backend API Mapping

| Feature | Frontend Page / Action | Backend Endpoint | DB Tables | Status |
|---|---|---|---|---|
| Email/Password Register | `login.html` | `POST /api/v1/auth/register` | `users`, `sessions` | IMPLEMENTED |
| Email/Password Login | `login.html` | `POST /api/v1/auth/login` | `users`, `sessions` | IMPLEMENTED |
| Google OAuth | `login.html` | `POST /api/auth/signin/google` → `/api/auth/callback/google` | `users`, `accounts`, `sessions` | IMPLEMENTED |
| Session Check | All app pages | `GET /api/v1/auth/me` | `sessions`, `users` | IMPLEMENTED |
| Sign Out | Sidebar | `POST /api/v1/auth/logout` | `sessions` | IMPLEMENTED |
| Health Probe | Ops / `start.ps1` | `GET /api/v1/health` | PostgreSQL + Redis ping | IMPLEMENTED |
| List Events | `event.html` | `GET /api/v1/events` | `events`, `event_agents` | IMPLEMENTED |
| Create Event (+ Auto Agent) | `event.html` | `POST /api/v1/events` | `events`, `event_agents` | PARTIAL → FIXING |
| Get / Update / Delete Event | `event.html`, `invitation.html`, `voice.html` | `GET/PATCH/DELETE /api/v1/events/[eventId]` | `events`, `event_agents` | PARTIAL → FIXING |
| Retry Agent Provisioning | `event.html` | `POST /api/v1/events/[eventId]/agent/provision` | `events`, `event_agents` | MISSING → ADDING |
| List / Add / Edit / Delete Contacts | `guests.html`, `test-call.html` | `GET/POST /api/v1/contacts`, `GET/PATCH/DELETE /api/v1/contacts/[contactId]` | `guests` | IMPLEMENTED |
| CSV Import | `guests.html` | `POST /api/v1/contacts/import` | `guests` | IMPLEMENTED |
| Logical Voice Packs | `voice.html` | `GET /api/v1/voice-packs` | Server config | MISSING → ADDING |
| Voice Profiles CRUD | Internal / `voice.html` | `GET/POST /api/v1/voices`, `GET/PATCH/DELETE /api/v1/voices/[voiceId]` | `voice_profiles` | IMPLEMENTED |
| Campaign CRUD & Lifecycle | `test-call.html`, `launch.html` | `GET/POST /api/v1/campaigns`, `POST /api/v1/campaigns/[campaignId]/{start,pause,resume,cancel}` | `campaigns`, `call_jobs`, `call_attempts` | PARTIAL → FIXING |
| Calls List & Detail | Reporting | `GET /api/v1/calls`, `GET /api/v1/calls/[callId]`, `GET /api/v1/campaigns/[campaignId]/calls` | `call_jobs`, `call_attempts`, `transcripts` | IMPLEMENTED |
| RSVP List & Manual Update | `event.html` | `GET /api/v1/rsvps`, `PATCH /api/v1/rsvps/[rsvpId]` | `rsvps` | IMPLEMENTED |
| Event-Scoped Dashboard | `event.html` | `GET /api/v1/dashboard/summary?eventId=` | `events`, `guests`, `campaigns`, `call_jobs`, `rsvps` | IMPLEMENTED (FE missing `?eventId=`) |
| Bolna Webhook | Provider → Backend | `POST /api/v1/webhooks/bolna` | `webhook_events`, `call_attempts`, `call_jobs`, `transcripts`, `rsvps` | PARTIAL → FIXING |
| Exotel Webhook | Provider → Backend | `POST /api/v1/webhooks/exotel/status` | `webhook_events`, `call_attempts`, `call_jobs` | IMPLEMENTED |
