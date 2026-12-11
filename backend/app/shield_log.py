"""Keeps every Scam Shield decision (wallet and bank API) so the bank console can show a live feed, totals and latency."""
from __future__ import annotations

import secrets
from datetime import datetime, timedelta, timezone

from app.core import store
from app.models import ShieldAssessmentRow
from app.scam_shield import PayContext, ShieldResult

CONSOLE_KEY = "_shield_console"  # one marker the bank console polls (1 read) instead of re-reading every decision


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def log(result: ShieldResult, *, source: str, user_id: str, amount: float, payee: str, upi_id: str, ctx: PayContext) -> str:
    row = ShieldAssessmentRow(
        id=secrets.token_hex(8), source=source, user_id=user_id, amount=amount, payee_name=payee[:80], upi_id=upi_id.lower(),
        decision=result.decision, score=result.score, scam_type=result.scam_type.key, codes=",".join(r.code for r in result.reasons),
        top_reason=result.reasons[0].text["en"] if result.reasons else "", on_call=ctx.on_call, latency_ms=result.latency_ms,
    )
    store.put(row)
    store.touch(CONSOLE_KEY)
    return row.id


def mark(user_id: str, upi_id: str, amount: float, outcome: str) -> None:
    """Record what happened after the decision, on the latest matching check from the last 30 minutes."""
    since = datetime.now(timezone.utc) - timedelta(minutes=30)
    rows = [r for r in store.query(ShieldAssessmentRow, user_id=user_id)
            if r.upi_id == upi_id.lower() and abs(r.amount - amount) < 0.01 and _aware(r.created_at) >= since]
    if rows:
        row = max(rows, key=lambda r: _aware(r.created_at))
        row.outcome = outcome
        store.put(row)
        store.touch(CONSOLE_KEY)
