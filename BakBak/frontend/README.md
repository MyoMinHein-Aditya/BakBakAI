# BakBak.ai frontend

Static HTML, CSS and JavaScript. No build step and no framework. The API contract is the backend branch's `docs/backend/FRONTEND_HANDOVER.md` and `docs/backend/API_CONTRACTS.md`.

## Run it

The backend uses Google sign-in with a session cookie. The pages call `/api/v1` on the same origin, so serve them from the same host as the backend (for example the Next.js `public/` folder, or a reverse proxy). Opening the files from disk or a different port will show "Could not reach the BakBak backend".

To point the pages at another base URL, set these before `js/app.js` loads:

```html
<script>
  window.BAKBAK_API_BASE = 'https://your-host/api/v1';
  window.BAKBAK_AUTH_BASE = 'https://your-host/api/auth';
</script>
```

## Pages

| File | Step | What it does | Backend calls |
| --- | --- | --- | --- |
| `index.html` | none | Landing page | none |
| `signin.html`, `signup.html` | none | Google sign-in and sign-up | `GET /auth/me`, `GET /api/auth/csrf`, `POST /api/auth/signin/google` |
| `event.html` | Overview | Create an event, show its summary and next step | `POST /events`, `GET /events/:id`, `GET /contacts` (count) |
| `guests.html` | 1 Guests | CSV file or pasted rows, import into the event | `POST /contacts/import`, `GET /contacts` (count) |
| `voice.html` | 2 Voice | Language, Sarvam voice profiles, play sample | `GET /voices`, `POST /voices` (adds the 37 Sarvam voices), `PATCH /events/:id` |
| `invitation.html` | 3 Invitation | Script with placeholders, preview, schedule | `PATCH /events/:id` (`scriptTemplate`) |
| `test-call.html` | 4 Test call | Four listening checks, gate to launch | none (see Known gaps) |
| `launch.html` | 5 Launch | Readiness list, confirmation, start a demo run | `POST /campaigns`, `POST /campaigns/:id/start` |

Every workflow page checks `GET /auth/me` first. If the user is signed out, the page links to `signin.html`, which returns them afterwards. The sidebar has a sign-out button (`POST /auth/logout`). The backend has Google login only, so there is no password form. Pages that need an event send the user to `event.html` if none exists yet.

## Data

Progress and the current event id are saved in the browser (`localStorage`, key `bakbak.state.v1`). The backend stores the event, guests, voices and campaigns. The browser stores only the ids and the choices made on each step.

## Script placeholders

The script uses `{{name}}`, `{{host}}`, `{{event}}`, `{{date}}`, `{{time}}` and `{{venue}}`, matching the backend's `scriptTemplate` example. The backend does not document how these are filled in at call time. Confirm this before a live call.

## Demo runs

`POST /campaigns/:id/start` runs the backend's `DEMO_SIMULATION` mode: at most five guests, no real Exotel calls, and no live Sarvam audio. The launch page says so, and it reports the number of call jobs created.

## Assets

- `assets/voices/*.mp4`: 37 voice samples. Each one is the Hindi introduction, with the voice's name in the first line.
- `assets/logo.svg`, `assets/favicon.svg`: copied from `BakBak/Logos`.

## Known gaps

- The backend has no test-call endpoint, so the test-call page cannot place a call. Its four checks can still be ticked, and launch needs them.
- Only the Hindi sample clips exist. English and Marathi voices need their own clips.
- Placeholder rendering at call time is not confirmed by the backend.
- The landing page numbers and "5 spots left" are sample values.
- The pages were checked with headless Chrome against a mock API only. Sign-in and the real backend have not been tested end to end.
