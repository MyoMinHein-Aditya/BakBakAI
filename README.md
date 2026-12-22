# BakBak.ai frontend

Static HTML, CSS and JavaScript. No build step and no framework.

## Run it

Open `index.html` in a browser, or serve the folder with any static server, for example:

```powershell
python -m http.server 8080 --directory D:\Workspace\Projects\AIBootstrapper\BakBak\frontend
```

Then go to http://localhost:8080.

## Pages

| File | Step | What it does |
| --- | --- | --- |
| `index.html` | — | Landing page |
| `event.html` | Overview | Progress, stats, next step |
| `guests.html` | 1 Guests | CSV upload or pasted rows, validation, duplicates |
| `voice.html` | 2 Voice | Language, voice picker, play sample (Sarvam Bulbul v3 clips) |
| `invitation.html` | 3 Invitation | Script with fields, live preview, schedule |
| `test-call.html` | 4 Test call | Phone number, four checks, gate to launch |
| `launch.html` | 5 Launch | Readiness list, confirmation, start calling |

## Data

Progress is saved in the browser (`localStorage`, key `bakbak.state.v1`). Nothing leaves the browser until a backend exists.

## Backend

These calls go to `window.BAKBAK_API` (default `/api`). The backend is not built yet, so the pages show an error instead of pretending the action worked:

- `POST /api/test-calls` with `{ phone, voice, language, script }`
- `POST /api/campaigns` with `{ guests, language, voice, script, schedule }`

## Assets

- `assets/voices/*.mp4`: 37 voice samples. Each one is the Hindi introduction, with the voice's name in the first line.
- `assets/logo.svg`, `assets/favicon.svg`: copied from `BakBak/Logos`.

## Known gaps

- No backend, so test calls and launches cannot run.
- Only the Hindi sample clips exist. English and Marathi voices need their own clips.
- The landing page numbers and "5 spots left" are sample values.
