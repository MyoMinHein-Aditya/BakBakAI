"""Pay-as-you-go wallet. Amounts are whole paise (100 paise = 1 rupee), GST included."""
from __future__ import annotations

import math
from typing import Any

from app import db
from app.config import call_price_paise
from app.errors import AppError, NotFoundError, ValidationError

MAX_TOPUP_PAISE = 10_000_000


def format_rupees(paise: int) -> str:
    return f"Rs {paise / 100:.2f}"


def billable_minutes(duration_seconds: int) -> int:
    return math.ceil(duration_seconds / 60) if duration_seconds > 0 else 0


def insufficient_balance(balance: int, needed: int) -> AppError:
    return AppError(
        "INSUFFICIENT_BALANCE",
        f"Not enough balance. Calls are billed per minute, and this needs at least {format_rupees(needed)} "
        f"(one minute per guest) but the wallet has {format_rupees(balance)}. Ask the BakBak admin to add credit.",
        402,
        {"balancePaise": balance, "neededPaise": needed},
    )


async def assert_can_afford(user_id: str, call_count: int) -> None:
    needed = call_price_paise() * call_count
    if needed == 0:
        return
    balance = await db.fetchval("SELECT balance_paise FROM bk.users WHERE id = $1", user_id) or 0
    if balance < needed:
        raise insufficient_balance(balance, needed)


async def charge_completed_call(user_id: str, call_attempt_id: str, duration_seconds: int, label: str | None = None) -> None:
    """Bills a finished call once: price per started minute, never taking the balance below zero."""
    minutes = billable_minutes(duration_seconds)
    price = call_price_paise()
    cost = minutes * price
    if cost == 0:
        return
    async with db.Transaction() as conn:
        # The unique call_attempt_id makes this idempotent; the conflict means it was already billed.
        if await db.fetchval("SELECT 1 FROM bk.wallet_transactions WHERE call_attempt_id = $1", call_attempt_id, conn=conn):
            return
        balance = await db.fetchval("SELECT balance_paise FROM bk.users WHERE id = $1 FOR UPDATE", user_id, conn=conn) or 0
        taken = min(cost, balance)
        after = balance - taken
        if taken > 0:
            await db.execute("UPDATE bk.users SET balance_paise = $2, updated_at = $3 WHERE id = $1", user_id, after, db.utcnow(), conn=conn)
        shortfall = cost - taken
        note = f"{minutes} min x {format_rupees(price)}" + (f" - {label}" if label else "")
        if shortfall > 0:
            note += f" (wallet was short by {format_rupees(shortfall)})"
        await db.insert(
            "wallet_transactions",
            {
                "id": db.new_id(), "userId": user_id, "type": "CALL_CHARGE", "amountPaise": -taken,
                "balanceAfterPaise": after, "callAttemptId": call_attempt_id, "note": note, "createdAt": db.utcnow(),
            },
            conn=conn,
        )


async def admin_overview() -> dict[str, Any]:
    users = await db.fetch(
        "SELECT u.id, u.name, u.email, u.phone_e164, u.role, u.balance_paise, u.created_at, "
        "(SELECT count(*) FROM bk.events e WHERE e.user_id = u.id) AS event_count "
        "FROM bk.users u WHERE u.deleted_at IS NULL ORDER BY u.created_at ASC"
    )
    ledger = await db.fetch(
        "SELECT user_id, type::text AS type, sum(amount_paise)::int AS total, count(*)::int AS n "
        "FROM bk.wallet_transactions GROUP BY user_id, type"
    )
    last_calls = {r["userId"]: r["last"] for r in await db.fetch("SELECT user_id, max(created_at) AS last FROM bk.call_attempts GROUP BY user_id")}
    by_user: dict[str, dict[str, int]] = {}
    for r in ledger:
        e = by_user.setdefault(r["userId"], {"topped": 0, "spent": 0, "calls": 0})
        if r["type"] == "CALL_CHARGE":
            e["spent"] += -r["total"]
            e["calls"] += r["n"]
        elif r["total"] > 0:
            e["topped"] += r["total"]
        else:
            e["spent"] += -r["total"]
    out = []
    for u in users:
        e = by_user.get(u["id"], {"topped": 0, "spent": 0, "calls": 0})
        out.append(
            {
                "userId": u["id"], "name": u["name"], "email": u["email"], "phone": u["phoneE164"], "role": u["role"],
                "balancePaise": u["balancePaise"], "totalToppedUpPaise": e["topped"], "totalSpentPaise": e["spent"],
                "callsCharged": e["calls"], "eventCount": u["eventCount"], "lastCallAt": last_calls.get(u["id"]),
                "joinedAt": u["createdAt"],
            }
        )
    return {
        "callPricePaise": call_price_paise(),
        "totals": {
            "users": len(out),
            "balancePaise": sum(r["balancePaise"] for r in out),
            "toppedUpPaise": sum(r["totalToppedUpPaise"] for r in out),
            "spentPaise": sum(r["totalSpentPaise"] for r in out),
            "callsCharged": sum(r["callsCharged"] for r in out),
        },
        "users": out,
    }


async def adjust_wallet(admin_id: str, user_id: str, amount_paise: int, note: str | None) -> dict[str, int]:
    if amount_paise == 0:
        raise ValidationError("Amount must be a whole number of paise and not zero")
    if abs(amount_paise) > MAX_TOPUP_PAISE:
        raise ValidationError(f"Amount cannot be more than {format_rupees(MAX_TOPUP_PAISE)} at once")
    async with db.Transaction() as conn:
        balance = await db.fetchval(
            "SELECT balance_paise FROM bk.users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", user_id, conn=conn
        )
        if balance is None:
            raise NotFoundError("User not found")
        if amount_paise < 0 and balance < -amount_paise:
            raise ValidationError(f"Cannot remove {format_rupees(-amount_paise)}; the balance is only {format_rupees(balance)}")
        after = balance + amount_paise
        await db.execute("UPDATE bk.users SET balance_paise = $2, updated_at = $3 WHERE id = $1", user_id, after, db.utcnow(), conn=conn)
        await db.insert(
            "wallet_transactions",
            {
                "id": db.new_id(), "userId": user_id, "type": "TOPUP" if amount_paise > 0 else "ADJUSTMENT",
                "amountPaise": amount_paise, "balanceAfterPaise": after, "note": (note or "").strip() or None,
                "createdById": admin_id, "createdAt": db.utcnow(),
            },
            conn=conn,
        )
    return {"balancePaise": after}


async def my_wallet(user_id: str) -> dict[str, Any]:
    balance = await db.fetchval("SELECT balance_paise FROM bk.users WHERE id = $1", user_id) or 0
    txs = await db.fetch(
        "SELECT id, type::text AS type, amount_paise, balance_after_paise, note, created_at FROM bk.wallet_transactions "
        "WHERE user_id = $1 ORDER BY created_at DESC LIMIT 50",
        user_id,
    )
    price = call_price_paise()
    return {
        "balancePaise": balance, "callPricePaise": price,
        "minutesRemaining": None if price == 0 else balance // price, "transactions": txs,
    }
