from __future__ import annotations

import re

E164 = re.compile(r"^\+[1-9]\d{7,14}$")


def try_normalize(raw: str, default_cc: str = "91") -> tuple[str | None, str]:
    """Returns (e164, "") or (None, reason). 10-digit and 0-prefixed numbers default to India."""
    if not isinstance(raw, str):
        return None, "Phone number must be a string"
    cleaned = re.sub(r"[\s\-().]", "", raw.strip())
    if not cleaned:
        return None, "Phone number is required"
    if cleaned.startswith("00"):
        cleaned = "+" + cleaned[2:]
    if cleaned.startswith("+"):
        if not E164.match(cleaned):
            return None, "Invalid E.164 phone number (expected + followed by 8 to 15 digits)"
        return cleaned, ""
    if not cleaned.isdigit():
        return None, "Phone number contains invalid characters"
    if len(cleaned) == 11 and cleaned.startswith("0"):
        candidate = f"+{default_cc}{cleaned[1:]}"
    elif len(cleaned) == 10:
        candidate = f"+{default_cc}{cleaned}"
    elif cleaned.startswith(default_cc) and len(cleaned) == 10 + len(default_cc):
        candidate = f"+{cleaned}"
    else:
        return None, "Phone number must be in E.164 format (e.g. +919876543210) or a valid 10-digit local number"
    if not E164.match(candidate):
        return None, "Normalized phone number is not valid E.164"
    return candidate, ""


def account_phone(value: str) -> str | None:
    """Sign-up rule: a 10-digit Indian mobile (starts 6-9) or any E.164 number."""
    compact = re.sub(r"[\s()-]", "", value)
    if re.match(r"^[6-9]\d{9}$", compact):
        return "+91" + compact
    return compact if E164.match(compact) else None
