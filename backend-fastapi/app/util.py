from __future__ import annotations

from datetime import datetime
from typing import Any

from fastapi import Request

from app.errors import ValidationError


def parse_dt(value: Any, field: str) -> datetime | None:
    if value is None or value == "":
        return None
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        raise ValidationError(f"{field} must be a valid date") from None
    return dt.replace(tzinfo=None) if dt.tzinfo is None else dt.astimezone(__import__("datetime").timezone.utc).replace(tzinfo=None)


def page_args(request: Request, default_limit: int = 20, max_limit: int = 100) -> tuple[int, int]:
    q = request.query_params
    try:
        page = int(q.get("page", 1))
        limit = int(q.get("limit", default_limit))
    except ValueError:
        raise ValidationError("page and limit must be numbers") from None
    if page < 1 or limit < 1 or limit > max_limit:
        raise ValidationError(f"page must be >= 1 and limit between 1 and {max_limit}")
    return page, limit


def clean_str(body: dict, key: str, *, required: bool = False, max_len: int = 500, nullable: bool = True) -> Any:
    """Returns the trimmed string, None when blank/absent, or raises when required."""
    if key not in body:
        if required:
            raise ValidationError(f"{key} is required")
        return ...  # absent
    value = body[key]
    if value is None:
        if required:
            raise ValidationError(f"{key} is required")
        return None
    value = str(value).strip()
    if not value:
        if required:
            raise ValidationError(f"{key} is required")
        return None
    if len(value) > max_len:
        raise ValidationError(f"{key} must be at most {max_len} characters")
    return value
