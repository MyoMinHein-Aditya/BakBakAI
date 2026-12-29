"""Thin asyncpg layer. Rows come back as camelCase dicts so the JSON matches the old API."""
from __future__ import annotations

import json
import re
import secrets
import uuid
from datetime import datetime, timezone
from typing import Any

import asyncpg

from app.config import database_schema, database_url

_pool: asyncpg.Pool | None = None


def utcnow() -> datetime:
    """Naive UTC. The columns are `timestamp without time zone`."""
    return datetime.now(timezone.utc).replace(tzinfo=None)


def new_id() -> str:
    return "c" + secrets.token_hex(12)


def new_uuid() -> str:
    return str(uuid.uuid4())


def qualify(sql: str) -> str:
    """`bk.users` becomes `"bakbak"."users"` (or plain `users` when no schema is set)."""
    schema = database_schema()
    return sql.replace("bk.", f'"{schema}".' if schema else "")


_camel_re = re.compile(r"_([a-z0-9])")


def camel(name: str) -> str:
    return _camel_re.sub(lambda m: m.group(1).upper(), name)


def snake(name: str) -> str:
    return re.sub(r"([A-Z])", lambda m: "_" + m.group(1).lower(), name)


def iso(value: datetime) -> str:
    return value.replace(tzinfo=None).isoformat(timespec="milliseconds") + "Z"


def to_json(value: Any) -> Any:
    """Make a row, list or scalar safe for JSON: datetimes as ISO strings, keys camelCased."""
    if isinstance(value, asyncpg.Record):
        value = dict(value)
    if isinstance(value, dict):
        return {k: to_json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [to_json(v) for v in value]
    if isinstance(value, datetime):
        return iso(value)
    return value


def row(record: asyncpg.Record | None) -> dict[str, Any] | None:
    if record is None:
        return None
    return {camel(k): v for k, v in dict(record).items()}


def rows(records: list[asyncpg.Record]) -> list[dict[str, Any]]:
    return [row(r) for r in records]  # type: ignore[misc]


async def _init(conn: asyncpg.Connection) -> None:
    for typ in ("json", "jsonb"):
        await conn.set_type_codec(typ, encoder=json.dumps, decoder=json.loads, schema="pg_catalog")


async def pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        _pool = await asyncpg.create_pool(
            database_url(),
            min_size=1,
            max_size=5,
            statement_cache_size=0,  # Supabase's transaction pooler cannot keep prepared statements.
            init=_init,
            command_timeout=30,
        )
    return _pool


async def close_pool() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None


async def fetch(sql: str, *args: Any, conn: asyncpg.Connection | None = None) -> list[dict[str, Any]]:
    runner = conn or await pool()
    return rows(await runner.fetch(qualify(sql), *args))


async def fetchrow(sql: str, *args: Any, conn: asyncpg.Connection | None = None) -> dict[str, Any] | None:
    runner = conn or await pool()
    return row(await runner.fetchrow(qualify(sql), *args))


async def fetchval(sql: str, *args: Any, conn: asyncpg.Connection | None = None) -> Any:
    runner = conn or await pool()
    return await runner.fetchval(qualify(sql), *args)


async def execute(sql: str, *args: Any, conn: asyncpg.Connection | None = None) -> str:
    runner = conn or await pool()
    return await runner.execute(qualify(sql), *args)


class Transaction:
    """`async with Transaction() as conn:` and pass `conn=conn` to the helpers above."""

    async def __aenter__(self) -> asyncpg.Connection:
        self._conn = await (await pool()).acquire()
        self._tx = self._conn.transaction()
        await self._tx.start()
        return self._conn

    async def __aexit__(self, exc_type, exc, tb) -> None:
        try:
            if exc_type is None:
                await self._tx.commit()
            else:
                await self._tx.rollback()
        finally:
            await (await pool()).release(self._conn)


async def insert(table: str, data: dict[str, Any], *, conn: asyncpg.Connection | None = None) -> dict[str, Any]:
    """Insert a camelCase dict into `table` and return the new row."""
    cols = [snake(k) for k in data]
    marks = ", ".join(f"${i + 1}" for i in range(len(cols)))
    sql = f'INSERT INTO bk.{table} ({", ".join(cols)}) VALUES ({marks}) RETURNING *'
    return await fetchrow(sql, *data.values(), conn=conn)  # type: ignore[return-value]


async def update(
    table: str, row_id: str, data: dict[str, Any], *, conn: asyncpg.Connection | None = None, touch: bool = True
) -> dict[str, Any] | None:
    """Update the row with this id from a camelCase dict, bumping updated_at."""
    data = dict(data)
    if touch:
        data["updatedAt"] = utcnow()
    sets = ", ".join(f"{snake(k)} = ${i + 2}" for i, k in enumerate(data))
    sql = f"UPDATE bk.{table} SET {sets} WHERE id = $1 RETURNING *"
    return await fetchrow(sql, row_id, *data.values(), conn=conn)


def page_meta(page: int, limit: int, total: int) -> dict[str, int]:
    return {"page": page, "limit": limit, "total": total, "totalPages": 0 if total == 0 else -(-total // limit)}
