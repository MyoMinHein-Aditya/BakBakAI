from __future__ import annotations

from typing import Any

from fastapi.responses import JSONResponse

from app.db import to_json


def ok(data: Any, status: int = 200, meta: dict | None = None) -> JSONResponse:
    body: dict[str, Any] = {"ok": True, "data": to_json(data)}
    if meta:
        body["meta"] = meta
    return JSONResponse(body, status_code=status)


def err_body(code: str, message: str, details: Any = None) -> dict[str, Any]:
    error: dict[str, Any] = {"code": code, "message": message}
    if details is not None:
        error["details"] = to_json(details)
    return {"ok": False, "error": error}
