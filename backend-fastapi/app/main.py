from __future__ import annotations

import logging
import uuid

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.errors import AppError
from app.http import err_body
from app.routers import accounts, calls, campaigns, events, guests, misc, rsvps, voices

log = logging.getLogger("bakbak")
app = FastAPI(title="BakBak API", docs_url=None, redoc_url=None)

for module in (accounts, events, guests, voices, rsvps, campaigns, calls, misc):
    app.include_router(module.router, prefix="/api/v1")

try:  # the voice routes need the websockets/audio modules; keep the REST API up even if they fail to import
    from app.voice import routes as voice_routes

    app.include_router(voice_routes.router, prefix="/api/voice")
except ImportError as exc:  # pragma: no cover
    log.warning("Voice routes not loaded: %s", exc)


@app.middleware("http")
async def request_id(request: Request, call_next):
    rid = request.headers.get("x-request-id") or str(uuid.uuid4())
    response = await call_next(request)
    response.headers["x-request-id"] = rid
    return response


@app.exception_handler(AppError)
async def app_error(_: Request, exc: AppError):
    return JSONResponse(err_body(exc.code, exc.message, exc.details), status_code=exc.status)


@app.exception_handler(RequestValidationError)
async def bad_request(_: Request, exc: RequestValidationError):
    return JSONResponse(err_body("VALIDATION_ERROR", "Invalid request"), status_code=400)


@app.exception_handler(StarletteHTTPException)
async def http_error(_: Request, exc: StarletteHTTPException):
    code = {404: "NOT_FOUND", 405: "METHOD_NOT_ALLOWED"}.get(exc.status_code, "ERROR")
    return JSONResponse(err_body(code, "Resource not found" if exc.status_code == 404 else str(exc.detail)), status_code=exc.status_code)


@app.exception_handler(Exception)
async def unexpected(request: Request, exc: Exception):
    log.exception("Unhandled error on %s", request.url.path)
    return JSONResponse(err_body("INTERNAL_ERROR", "Something went wrong"), status_code=500)
