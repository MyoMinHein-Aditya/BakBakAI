from __future__ import annotations

import csv
import io
import json
from typing import Any

from fastapi import APIRouter, Request

from app import db
from app.errors import ConflictError, ForbiddenError, NotFoundError, ValidationError
from app.http import ok
from app.phone import try_normalize
from app.routers.accounts import read_json
from app.routers.events import _own_event
from app.security import Actor, require_auth
from app.util import clean_str, page_args

router = APIRouter()
MAX_CSV_BYTES, MAX_CSV_ROWS = 1_000_000, 1000


def _meta_from(body: dict[str, Any], base: dict | None = None) -> dict | None:
    meta = dict(base or {})
    for k in ("relationshipTag", "maxPartySize", "notes"):
        if k in body and body[k] not in (None, ""):
            meta[k] = body[k]
    return meta or None


async def _own_guest(actor: Actor, guest_id: str) -> dict[str, Any]:
    g = await db.fetchrow("SELECT * FROM bk.guests WHERE id = $1 AND deleted_at IS NULL", guest_id)
    if not g:
        raise NotFoundError("Guest not found")
    if g["userId"] != actor.user_id and actor.role != "admin":
        raise ForbiddenError("You do not have permission to access this guest")
    return g


async def _add_guest(actor: Actor, event: dict, name: str, phone: str, lang: str | None, meta: dict | None) -> tuple[dict, bool]:
    """Returns (guest, restored). Raises ConflictError for an active duplicate."""
    dup = await db.fetchrow("SELECT * FROM bk.guests WHERE event_id = $1 AND phone_e164 = $2", event["id"], phone)
    if dup and dup["deletedAt"] is None:
        raise ConflictError("A guest with this phone number already exists for this event")
    now = db.utcnow()
    if dup:
        restored = await db.update(
            "guests", dup["id"], {"deletedAt": None, "name": name, "preferredLanguage": lang, "metadata": meta, "isEligible": True}
        )
        return restored, True  # type: ignore[return-value]
    guest = await db.insert(
        "guests",
        {"id": db.new_id(), "userId": event["userId"], "eventId": event["id"], "name": name, "phoneE164": phone,
         "preferredLanguage": lang, "metadata": meta, "isEligible": True, "createdAt": now, "updatedAt": now},
    )
    return guest, False


@router.get("/contacts")
async def list_guests(request: Request):
    actor = await require_auth(request)
    page, limit = page_args(request)
    q = request.query_params
    where, args = ["g.user_id = $1", "g.deleted_at IS NULL"], [actor.user_id]
    if q.get("eventId"):
        args.append(q["eventId"])
        where.append(f"g.event_id = ${len(args)}")
    if q.get("search"):
        args.append(f"%{q['search'].strip()}%")
        where.append(f"(g.name ILIKE ${len(args)} OR g.phone_e164 ILIKE ${len(args)})")
    clause = " AND ".join(where)
    total = await db.fetchval(f"SELECT count(*) FROM bk.guests g WHERE {clause}", *args)
    items = await db.fetch(
        f"SELECT g.* FROM bk.guests g WHERE {clause} ORDER BY g.created_at DESC LIMIT {limit} OFFSET {(page - 1) * limit}", *args
    )
    return ok(items, meta=db.page_meta(page, limit, total))


@router.post("/contacts")
async def create_guest(request: Request):
    actor = await require_auth(request)
    body = await read_json(request)
    event = await _own_event(actor, str(body.get("eventId", "")).strip() or "-")
    name = clean_str(body, "name", required=True, max_len=150)
    phone, reason = try_normalize(str(body.get("phoneE164", body.get("phone", ""))))
    if phone is None:
        raise ValidationError(reason)
    lang = clean_str(body, "preferredLanguage", max_len=20)
    guest, _ = await _add_guest(actor, event, name, phone, None if lang is ... else lang, _meta_from(body))
    return ok(guest, 201)


@router.get("/contacts/{guest_id}")
async def get_guest(guest_id: str, request: Request):
    return ok(await _own_guest(await require_auth(request), guest_id))


@router.patch("/contacts/{guest_id}")
async def update_guest(guest_id: str, request: Request):
    actor = await require_auth(request)
    g = await _own_guest(actor, guest_id)
    body = await read_json(request)
    data: dict[str, Any] = {}
    name = clean_str(body, "name", max_len=150)
    if name is not ...:
        if name is None:
            raise ValidationError("name cannot be empty")
        data["name"] = name
    if "phoneE164" in body or "phone" in body:
        phone, reason = try_normalize(str(body.get("phoneE164", body.get("phone", ""))))
        if phone is None:
            raise ValidationError(reason)
        if phone != g["phoneE164"]:
            if await db.fetchval("SELECT 1 FROM bk.guests WHERE event_id = $1 AND phone_e164 = $2 AND deleted_at IS NULL AND id <> $3", g["eventId"], phone, guest_id):
                raise ConflictError("A guest with this phone number already exists for this event")
            data["phoneE164"] = phone
    lang = clean_str(body, "preferredLanguage", max_len=20)
    if lang is not ...:
        data["preferredLanguage"] = lang
    if "isEligible" in body:
        data["isEligible"] = bool(body["isEligible"])
    meta = _meta_from(body, g["metadata"] if isinstance(g["metadata"], dict) else None)
    if meta != g["metadata"]:
        data["metadata"] = meta
    if not data:
        raise ValidationError("At least one field must be provided for update")
    return ok(await db.update("guests", guest_id, data))


@router.delete("/contacts/{guest_id}")
async def delete_guest(guest_id: str, request: Request):
    actor = await require_auth(request)
    await _own_guest(actor, guest_id)
    await db.update("guests", guest_id, {"deletedAt": db.utcnow()})
    return ok({"id": guest_id, "deleted": True})


@router.post("/contacts/import")
async def import_guests(request: Request):
    actor = await require_auth(request)
    body = await read_json(request)
    event = await _own_event(actor, str(body.get("eventId", "")).strip() or "-")
    text = body.get("csvText")
    if not isinstance(text, str) or not text.strip():
        raise ValidationError("csvText is required")
    if len(text.encode()) > MAX_CSV_BYTES:
        raise ValidationError("CSV is larger than 1MB")
    reader = csv.DictReader(io.StringIO(text.lstrip("﻿")))
    headers = {(h or "").strip().lower(): h for h in (reader.fieldnames or [])}
    if "name" not in headers or "phone" not in headers:
        raise ValidationError("CSV must have name and phone columns")
    imported, duplicates, errors = 0, [], []
    seen: set[str] = set()
    rows = list(reader)
    if len(rows) > MAX_CSV_ROWS:
        raise ValidationError(f"CSV has more than {MAX_CSV_ROWS} rows")
    for i, raw in enumerate(rows, start=2):
        row = {k.strip().lower(): (v or "").strip() for k, v in raw.items() if k}
        name, phone_raw = row.get("name", ""), row.get("phone", "")
        if not name:
            errors.append({"row": i, "message": "name is required"})
            continue
        phone, reason = try_normalize(phone_raw)
        if phone is None:
            errors.append({"row": i, "message": reason})
            continue
        if phone in seen:
            duplicates.append({"row": i, "phone": phone})
            continue
        seen.add(phone)
        meta = {k: row[k] for k in ("relationshiptag", "notes") if row.get(k)}
        meta = {("relationshipTag" if k == "relationshiptag" else k): v for k, v in meta.items()} or None
        try:
            await _add_guest(actor, event, name, phone, row.get("preferredlanguage") or None, meta)
            imported += 1
        except ConflictError:
            duplicates.append({"row": i, "phone": phone})
    return ok({"importedCount": imported, "duplicateCount": len(duplicates), "errorCount": len(errors), "errors": errors, "duplicates": duplicates})
