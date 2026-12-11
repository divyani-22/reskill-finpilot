"""Scam Shield for banks and wallets: the same pre-payment check as FinPilot Pay, as an API, plus the console's data.

A bank or PSP calls POST /api/v1/assess before showing the UPI PIN screen, with the payment, what the phone knows about
the moment (call, screen sharing, the message) and a little payer history it already holds. It gets back ALLOW / WARN /
HOLD, the scam named and the reasons in English, Hindi and Marathi, in a few milliseconds. Nothing is stored about the
payer except the decision, for the console.

Auth: header X-Api-Key. Keys come from SHIELD_API_KEYS (comma-separated); the demo key works when that is unset.
"""
from __future__ import annotations

import os
import time
from datetime import date, datetime, timedelta, timezone

import pandas as pd
from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from app import scam_shield, shield_log
from app.core import store
from app.models import PaymentReviewRow, ScamReportRow, ShieldAssessmentRow
from app.scam_shield import SCAM_TYPES, PayContext

router = APIRouter()

DEMO_KEY = "fp_demo_key"


def api_key(x_api_key: str | None = Header(default=None)) -> str:
    keys = {k.strip() for k in os.getenv("SHIELD_API_KEYS", "").split(",") if k.strip()} or {DEMO_KEY}
    if x_api_key not in keys:
        raise HTTPException(401, "Missing or invalid X-Api-Key")
    return x_api_key


def _reported() -> set[str]:
    from app.api.pay_router import _reported as reported  # one registry for the wallet and the API

    return reported()


class AssessBody(BaseModel):
    payer_ref: str = Field(default="anonymous", max_length=64, description="Your own reference for the payer; never a name or number")
    amount: float = Field(gt=0, le=100_000)
    payee_name: str = Field(min_length=1, max_length=80)
    upi_id: str = Field(min_length=3, max_length=80, pattern=r"^[\w.\-]{2,}@[\w.\-]{2,}$")
    note: str | None = Field(default=None, max_length=120)
    context: PayContext = Field(default_factory=PayContext)
    known_payees: list[str] = Field(default_factory=list, max_length=500, description="UPI IDs this payer has paid before")
    usual_amount: float | None = Field(default=None, gt=0, description="The payer's typical (median) payment")
    balance: float | None = Field(default=None, ge=0)


def _history(body: AssessBody) -> pd.DataFrame:
    """The engine compares against past payments; a bank sends a summary, which we turn into the same shape."""
    typical = body.usual_amount or 500.0
    vpas = body.known_payees or ([] if body.usual_amount is None else [f"history{i}@bank" for i in range(5)])
    today = date.today()
    return pd.DataFrame([{"date": today - timedelta(days=i + 1), "amount": -typical, "merchant": v.split("@")[0], "category": "shopping",
                          "description": f"UPI to {v}"} for i, v in enumerate(vpas)],
                        columns=["date", "amount", "merchant", "category", "description"])


@router.post("/v1/assess")
def assess(body: AssessBody, _: str = Depends(api_key)) -> dict:
    """Before the PIN: ALLOW, WARN or HOLD, the scam type, and the reasons in English, Hindi and Marathi."""
    r = scam_shield.check(amount=body.amount, payee=body.payee_name.strip(), upi_id=body.upi_id, note=body.note, ctx=body.context,
                          df=_history(body), balance=body.balance or 0, reported=_reported())
    aid = shield_log.log(r, source="api", user_id=f"api:{body.payer_ref}", amount=body.amount, payee=body.payee_name.strip(),
                         upi_id=body.upi_id, ctx=body.context)
    return {"assessment_id": aid, **r.model_dump()}


class TextBody(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@router.post("/v1/check-message")
def check_message(body: TextBody, _: str = Depends(api_key)) -> dict:
    """An SMS, WhatsApp message, link, UPI ID or the contents of a UPI QR: scam, suspicious or clear, with reasons."""
    return scam_shield.check_message(body.text, reported=_reported()).model_dump()


# ---------------------------------------------------------------- console

def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


def _mask(user_id: str) -> str:
    if user_id.startswith("api:"):
        return user_id[4:][:18]
    return user_id if user_id.startswith("demo-") else f"user-{user_id[-4:]}"


_SUMMARY: dict[str, tuple[int, float, dict]] = {}
_SETTLE = min(store._TTL, 10.0) + 1.0  # after a change, other instances' 5 s read caches may still be stale: rebuild until it settles


@router.get("/console/summary")
def summary(_: str = Depends(api_key)) -> dict:
    """Everything the bank console shows. The console polls every few seconds, so this reads one change marker and
    rebuilds only after a new decision, outcome or report (keeps a free Firestore plan's daily reads intact)."""
    ver = store.live_version(shield_log.CONSOLE_KEY)
    hit = _SUMMARY.get("console")
    if hit and hit[0] == ver and hit[1] >= ver / 1000 + _SETTLE:
        return hit[2]
    out = _build_summary()
    _SUMMARY["console"] = (ver, time.time(), out)
    return out


def _build_summary() -> dict:
    """Volumes, decisions, money kept, latency, scam mix, the live feed and the registry."""
    rows = sorted(store.query(ShieldAssessmentRow), key=lambda r: _aware(r.created_at), reverse=True)
    prevented = store.query(PaymentReviewRow, status="prevented")
    lat = sorted(r.latency_ms for r in rows) or [0.0]
    pick = lambda q: round(lat[min(len(lat) - 1, int(round(q * (len(lat) - 1))))], 2)  # noqa: E731
    flagged = [r for r in rows if r.decision != "ALLOW"]
    types: dict[str, int] = {}
    signals: dict[str, int] = {}
    for r in flagged:
        types[r.scam_type] = types.get(r.scam_type, 0) + 1
        for c in filter(None, r.codes.split(",")):
            signals[c] = signals.get(c, 0) + 1
    registry = sorted(store.query(ScamReportRow), key=lambda r: (-r.reports, r.id))
    seed = [s for s in sorted(_reported()) if s not in {r.id for r in registry}]
    return {
        "totals": {"checked": len(rows), "ALLOW": sum(r.decision == "ALLOW" for r in rows), "WARN": sum(r.decision == "WARN" for r in rows),
                   "HOLD": sum(r.decision == "HOLD" for r in rows), "api": sum(r.source == "api" for r in rows)},
        "prevented": {"count": len(prevented), "amount": round(sum(r.amount for r in prevented), 2)},
        "family": {"sent": sum(r.outcome.startswith("sent_to_family") or r.outcome.startswith("family_") for r in rows),
                   "declined": sum(r.outcome == "family_declined" for r in rows)},
        "latency_ms": {"p50": pick(0.5), "p95": pick(0.95), "n": len(rows)},
        "by_type": [{"key": k, "title": SCAM_TYPES.get(k, ({"en": k},))[0]["en"], "count": v} for k, v in sorted(types.items(), key=lambda kv: -kv[1])],
        "by_signal": [{"code": k, "count": v} for k, v in sorted(signals.items(), key=lambda kv: -kv[1])][:10],
        "feed": [{"id": r.id, "at": _aware(r.created_at).isoformat(), "source": r.source, "payer": _mask(r.user_id), "payee_name": r.payee_name,
                  "upi_id": r.upi_id, "amount": r.amount, "decision": r.decision, "score": r.score, "scam_type": r.scam_type,
                  "scam_title": SCAM_TYPES.get(r.scam_type, ({"en": r.scam_type},))[0]["en"], "top_reason": r.top_reason,
                  "on_call": r.on_call, "latency_ms": r.latency_ms, "outcome": r.outcome,
                  "reported": r.upi_id in {x.id for x in registry} or r.upi_id in seed} for r in rows[:40]],
        "registry": [{"upi_id": r.id, "reports": r.reports, "reason": r.reasons, "at": _aware(r.created_at).isoformat()} for r in registry[:20]]
                    + [{"upi_id": s, "reports": 1, "reason": "Seeded for the demo", "at": None} for s in seed],
    }


class MuleBody(BaseModel):
    upi_id: str = Field(min_length=3, max_length=80, pattern=r"^[\w.\-]{2,}@[\w.\-]{2,}$")
    reason: str = Field(default="Marked as mule by bank analyst", max_length=120)


@router.post("/console/report")
def mark_mule(body: MuleBody, _: str = Depends(api_key)) -> dict:
    """Analyst action: add a payee to the registry, so every wallet and API caller holds payments to it from now on."""
    vpa = body.upi_id.lower()
    row = store.get(ScamReportRow, vpa) or ScamReportRow(id=vpa, reports=0)
    row.reports += 1
    row.reasons = body.reason[:120]
    store.put(row)
    store.touch(shield_log.CONSOLE_KEY)
    return {"upi_id": vpa, "reports": row.reports}


_EVAL: dict = {}


@router.get("/console/accuracy")
def accuracy(_: str = Depends(api_key)) -> dict:
    """The evaluation (app/eval/scam_eval.py), run on this server and kept for the life of the process."""
    if not _EVAL:
        from app.eval.scam_eval import run

        _EVAL.update(run())
    return _EVAL
