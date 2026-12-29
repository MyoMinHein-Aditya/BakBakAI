# BakBak API (FastAPI)

Python port of the Next.js backend. Same `/api/v1` paths, same JSON envelope, same cookies, same database (`bakbak` schema).

## Run locally
    pip install -r requirements.txt
    set BAKBAK_DB_POOLER_URL=<Supabase Transaction pooler string, port 6543>
    uvicorn app.main:app --port 8000

Other env names: DATABASE_SCHEMA (default bakbak), SUPER_ADMIN_EMAILS, SUPER_ADMIN_PASSWORD, VOICE_PROVIDER, BOLNA_*, EXOTEL_*, SARVAM_*, MAX_CALL_SECONDS, CALL_PRICE_PAISE.

## Tests
    python -m pytest tests

## Deploying
- REST API: Vercel works (`vercel.json` + `api/index.py`). Set the same env vars as above.
- Live-call WebSocket (`/api/voice/media`): **Vercel's Python runtime cannot hold a WebSocket**. Run this same app with `uvicorn` on any normal host (Render, Railway, Fly.io, a VPS) and point Exotel's Voicebot at `wss://KEY:TOKEN@<that host>/api/voice/media`.
- Sweeper: call `GET /api/voice/sweep?token=<EXOTEL_WEBHOOK_SECRET>` every minute from a cron.
