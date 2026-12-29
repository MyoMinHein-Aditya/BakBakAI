"""Environment settings. Same variable names as the old Next.js backend, so .env.local keeps working."""
from __future__ import annotations

import os


def env(name: str, default: str | None = None) -> str | None:
    value = os.environ.get(name)
    if value is None or value.strip() == "":
        return default
    return value.strip()


def env_int(name: str, default: int) -> int:
    try:
        return int(env(name) or default)
    except ValueError:
        return default


def env_bool(name: str) -> bool:
    return (env(name, "false") or "false").lower() == "true"


def database_url() -> str:
    url = env("BAKBAK_DB_POOLER_URL") or env("BAKBAK_DATABASE_URL") or env("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not set")
    return url


def database_schema() -> str | None:
    return env("DATABASE_SCHEMA")


def call_price_paise() -> int:
    return env_int("CALL_PRICE_PAISE", 600)


def super_admin_emails() -> list[str]:
    return [e.strip().lower() for e in (env("SUPER_ADMIN_EMAILS", "") or "").split(",") if e.strip()]


def is_production() -> bool:
    return (env("NODE_ENV", "development") or "").lower() == "production" or bool(env("VERCEL"))


def app_url() -> str:
    return env("NEXT_PUBLIC_APP_URL", "http://localhost:3000") or "http://localhost:3000"


def voice_provider() -> str:
    return (env("VOICE_PROVIDER", "demo") or "demo").lower()
