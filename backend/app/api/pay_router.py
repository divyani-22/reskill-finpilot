"""Demo UPI pay app: books a scanned-QR payment into a user's ledger (no real money moves).

The phone demo app (/pay) posts here; the transaction is stored like any other, so the dashboard, budgets and
insights update from it. /live is a cheap change counter the open dashboard polls to refresh itself.
"""
from __future__ import annotations

import secrets
import json
from datetime import date, datetime, timedelta, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, Field

from app.ingest.snapshot import _transactions_df
from app.models import BudgetRow, PairRow, PayApprovalRow, PayLimitRow, PaymentReviewRow, ScamReportRow, TrustedContactRow
from app.payment_check import assess
from app import scam_shield, shield_log
from app.scam_shield import SCAM_TYPES, PayContext, Reason, ScamType, ShieldResult

from app.core import store
from app.core.auth import resolve_user_id
from app.ingest.categorize import categorize
from app.models import AccountRow, TransactionRow
from app.schemas import AccountType

router = APIRouter()


class PayBody(BaseModel):
    payee_name: str = Field(min_length=1, max_length=80)
    upi_id: str = Field(min_length=3, max_length=80, pattern=r"^[\w.\-]{2,}@[\w.\-]{2,}$")
    amount: float = Field(gt=0, le=100_000)  # UPI per-transaction limit
    note: str | None = Field(default=None, max_length=80)
    # Scam Shield: what the phone knows about this moment, and which warning (if any) the user has already seen.
    context: PayContext = Field(default_factory=PayContext)
    shield_ack: Literal["none", "warn", "hold"] = "none"
    approval_id: str | None = Field(default=None, max_length=40)  # a trusted contact's approval, when one is needed


def _inr(v: float) -> str:
    return f"₹{v:,.0f}"


def _account(user_id: str) -> AccountRow:
    accounts = store.query(AccountRow, user_id=user_id)
    bank = next((a for a in accounts if a.type == AccountType.checking.value and a.name.lower() != "cash"), None)
    if bank or accounts:
        return bank or accounts[0]
    acc = AccountRow(user_id=user_id, name="UPI account", type=AccountType.checking.value, balance=0)
    store.put(acc)
    return acc


PAIR_DAYS = 30


async def payer(user_id: str, authorization: str | None = Header(default=None), x_pair_code: str | None = Header(default=None)) -> str:
    """The website authenticates normally; the phone app has no login, so it sends the pairing code the signed-in website created."""
    if x_pair_code:
        pair = store.get(PairRow, x_pair_code)
        if pair is None or pair.user_id != user_id or datetime.now(timezone.utc) - pair.created_at > timedelta(days=PAIR_DAYS):
            raise HTTPException(403, "Pairing code is invalid or expired. Pair the phone again from the dashboard.")
        if pair.claimed_at is None:
            pair.claimed_at = datetime.now(timezone.utc)
            store.put(pair)
        return user_id
    return await resolve_user_id(user_id, authorization)


@router.post("/pay/{user_id}/pair")
def make_pair(user_id: str = Depends(resolve_user_id)) -> dict:
    """Signed-in website: mint a code so the phone app can book payments into THIS account."""
    pair = PairRow(id=secrets.token_urlsafe(8), user_id=user_id)
    store.put(pair)
    return {"code": pair.id, "expires_in_days": PAIR_DAYS}


@router.get("/pay/{user_id}/pair")
def pair_status(code: str | None = None, user_id: str = Depends(resolve_user_id)) -> dict:
    """Website: has the phone opened this code yet, and is any phone paired to this account?"""
    pairs = store.query(PairRow, user_id=user_id)
    return {"claimed": any(p.id == code and p.claimed_at for p in pairs), "connected": any(p.claimed_at for p in pairs)}


@router.get("/pay/{user_id}/history")
def history(limit: int = 15, user_id: str = Depends(payer)) -> list[dict]:
    """Newest payments made by UPI, for the phone app's history list (the same ledger the dashboard reads)."""
    rows = [t for t in store.query(TransactionRow, user_id=user_id) if (t.description or "").startswith("UPI to")]
    rows.sort(key=lambda r: (r.date, r.created_at), reverse=True)
    return [{"id": t.id, "merchant": t.merchant, "amount": -t.amount, "date": t.date.isoformat(), "category": t.category} for t in rows[: max(1, min(limit, 50))]]


# Demo-day seed for the community registry: IDs "reported" before the demo, so a judge can try one.
SEED_REPORTED = {"rewards.claim99@ybl", "electricity.bill.update@axl", "kbc.lottery.prize@ybl"}


def _reported() -> set[str]:
    return SEED_REPORTED | {r.id for r in store.query(ScamReportRow)}


def _shield(user_id: str, body: PayBody) -> ShieldResult:
    acc = _account(user_id)
    df = _transactions_df(store.query(TransactionRow, user_id=user_id))
    result = scam_shield.check(
        amount=body.amount, payee=body.payee_name.strip(), upi_id=body.upi_id, note=body.note, ctx=body.context,
        df=df, balance=acc.balance, reported=_reported(),
    )
    contact = _contact(user_id)
    if contact and contact.elder_mode and body.amount >= contact.threshold and result.decision == "ALLOW":
        # elder mode: a big payment waits for the trusted contact even when nothing else looks wrong
        title, advice = SCAM_TYPES["elder_limit"]
        reason = Reason(code="elder_limit", weight=0, text=scam_shield._fill("elder_limit", amount=_inr(contact.threshold), name=contact.name))
        result = result.model_copy(update={"decision": "WARN", "scam_type": ScamType(key="elder_limit", title=title, advice=advice),
                                           "reasons": [reason, *result.reasons]})
    return result


# ---------------------------------------------------------------- trusted contact (family approval)

DEMO_CONTACTS = {"demo-priya": ("Rishi", "Husband", "Priya")}  # ready for the demo; the token is public like the demo data
APPROVAL_VALID = timedelta(minutes=30)


def _contact(user_id: str) -> TrustedContactRow | None:
    row = store.get(TrustedContactRow, user_id)
    if row is None and user_id in DEMO_CONTACTS:
        name, relation, owner = DEMO_CONTACTS[user_id]
        row = TrustedContactRow(id=user_id, user_id=user_id, name=name, relation=relation, owner_name=owner, token=f"{user_id}-family")
        store.put(row)
    return row


def _approval_needed(user_id: str, shield: ShieldResult) -> TrustedContactRow | None:
    """The contact whose approval this payment needs: every HOLD, and in elder mode every warning too."""
    c = _contact(user_id)
    if c and (shield.decision == "HOLD" or (c.elder_mode and shield.decision == "WARN")):
        return c
    return None


def _public(c: TrustedContactRow | None) -> dict | None:
    return {"name": c.name, "relation": c.relation} if c else None


def _record_prevented(user_id: str, body: PayBody, shield: ShieldResult, by: str | None = None) -> str:
    rid = secrets.token_hex(8)
    who = f"{by} declined it" if by else "the user cancelled"
    headline = f"Scam Shield stopped {_inr(body.amount)} to {body.payee_name.strip()}. {shield.scam_type.title['en']}."
    payload = {"id": rid, "heavy": False, "verdict": "suspicious", "headline": headline, "checks": [], "impact": None,
               "insights": [r.text["en"] for r in shield.reasons], "shield": shield.model_dump(), "stopped_by": who}
    store.put(PaymentReviewRow(id=rid, user_id=user_id, payee_name=body.payee_name.strip(), amount=body.amount, heavy=False,
                               verdict="suspicious", status="prevented", payload=json.dumps(payload)))
    return rid


@router.post("/pay/{user_id}/precheck")
def precheck(body: PayBody, user_id: str = Depends(payer)) -> dict:
    """Scam Shield, before the PIN: ALLOW, WARN or HOLD with the reasons in English, Hindi and Marathi, and whether the
    trusted contact must approve first. Books nothing."""
    shield = _shield(user_id, body)
    contact = _approval_needed(user_id, shield)
    shield_log.log(shield, source="wallet", user_id=user_id, amount=body.amount, payee=body.payee_name.strip(), upi_id=body.upi_id, ctx=body.context)
    return shield.model_dump() | {"approval": {"required": contact is not None, "contact": _public(contact or _contact(user_id))}}


@router.post("/pay/{user_id}/shield/cancel")
def shield_cancel(body: PayBody, user_id: str = Depends(payer)) -> dict:
    """The user took the warning and cancelled: keep it, so the dashboard can show the scam that was stopped."""
    shield_log.mark(user_id, body.upi_id, body.amount, "cancelled")
    return {"id": _record_prevented(user_id, body, _shield(user_id, body)), "status": "prevented"}


class MessageBody(BaseModel):
    text: str = Field(min_length=1, max_length=4000)


@router.post("/pay/{user_id}/check-message")
def check_message(body: MessageBody, user_id: str = Depends(payer)) -> dict:
    """Paste an SMS / WhatsApp message, a link, a UPI ID or a scanned QR: scam signs before anything is paid."""
    known = scam_shield.known_vpas(_transactions_df(store.query(TransactionRow, user_id=user_id)))
    return scam_shield.check_message(body.text, reported=_reported(), known=known).model_dump()


class ReportBody(BaseModel):
    upi_id: str = Field(min_length=3, max_length=80, pattern=r"^[\w.\-]{2,}@[\w.\-]{2,}$")
    reason: str | None = Field(default=None, max_length=120)


@router.post("/pay/{user_id}/report-vpa")
def report_vpa(body: ReportBody, user_id: str = Depends(payer)) -> dict:
    """Add a UPI ID to the community scam registry; from now on Scam Shield holds every payment to it."""
    vpa = body.upi_id.lower()
    row = store.get(ScamReportRow, vpa)
    if row is None:
        row = ScamReportRow(id=vpa, reports=0)
    row.reports += 1
    row.reasons = (body.reason or row.reasons)[:120]
    store.put(row)
    store.touch(shield_log.CONSOLE_KEY)
    return {"upi_id": vpa, "reports": row.reports}


@router.get("/pay/{user_id}/shield/stats")
def shield_stats(user_id: str = Depends(payer)) -> dict:
    """Scams stopped for this user: how many and how much money stayed in the account."""
    rows = [r for r in store.query(PaymentReviewRow, user_id=user_id) if r.status == "prevented"]
    return {"prevented": len(rows), "amount_saved": round(sum(r.amount for r in rows), 2), "registry_size": len(_reported())}


@router.post("/pay/{user_id}")
def pay(body: PayBody, user_id: str = Depends(payer)) -> dict:
    # Scam Shield runs on the server too, so a client that skips the warning screen still cannot pay through a HOLD.
    shield = _shield(user_id, body)
    need = {"ALLOW": "none", "WARN": "warn", "HOLD": "hold"}[shield.decision]
    order = ["none", "warn", "hold"]
    if order.index(body.shield_ack) < order.index(need):
        raise HTTPException(409, f"Scam Shield: {shield.scam_type.title['en']}. Review the warning before paying.")
    contact = _approval_needed(user_id, shield)
    approval = None
    if contact:
        approval = store.get(PayApprovalRow, body.approval_id) if body.approval_id else None
        fresh = approval is not None and approval.decided_at is not None and datetime.now(timezone.utc) - _aware(approval.decided_at) <= APPROVAL_VALID
        if not (approval and approval.user_id == user_id and approval.status == "approved" and fresh
                and approval.upi_id.lower() == body.upi_id.lower() and abs(approval.amount - body.amount) < 0.01):
            raise HTTPException(409, f"Scam Shield: this payment needs {contact.name}'s approval first.")
    acc = _account(user_id)
    merchant = body.payee_name.strip()
    category = categorize(merchant, body.amount).value
    before = _transactions_df(store.query(TransactionRow, user_id=user_id))  # history excludes this payment
    budget = next((b.monthly_limit for b in store.query(BudgetRow, user_id=user_id) if b.category == category), None)
    row = TransactionRow(
        user_id=user_id, account_id=acc.id, date=date.today(), amount=-body.amount, merchant=merchant,
        category=category, description=f"UPI to {body.upi_id}" + (f": {body.note}" if body.note else ""),
        review_status="reviewed", reviewed_at=datetime.now(timezone.utc),
    )
    review = assess(
        txn_id=row.id, df=before, amount=body.amount, payee=merchant, upi_id=body.upi_id, category=category,
        balance_before=acc.balance, budget_limit=budget,
    )
    limit = store.get(PayLimitRow, user_id)
    refusal = None
    if body.amount > acc.balance:
        refusal = f"Insufficient balance. Available {_inr(acc.balance)}, payment {_inr(body.amount)}."
    elif limit is not None and body.amount > limit.per_payment:
        refusal = f"Over your payment limit of {_inr(limit.per_payment)}. Raise it on your FinPilot dashboard to pay this."
    if refusal:  # nothing is booked; the attempt is kept so the dashboard can show why it was stopped
        review = review.model_copy(update={"heavy": False, "verdict": "suspicious", "headline": refusal})
        store.put(PaymentReviewRow(id=row.id, user_id=user_id, payee_name=merchant, amount=body.amount, heavy=False,
                                   verdict="suspicious", status="blocked", payload=review.model_dump_json()))
        raise HTTPException(402, refusal)
    acc.balance = round(acc.balance - body.amount, 2)
    rows: list = [row, acc]
    if shield.decision != "ALLOW":  # paid despite a warning: keep it on the dashboard so it can be reported in one tap
        payload = review.model_dump() | {"shield": shield.model_dump()}
        rows.append(PaymentReviewRow(id=row.id, user_id=user_id, payee_name=merchant, amount=body.amount, heavy=review.heavy,
                                     verdict="suspicious" if shield.decision == "HOLD" else "review", status="open",
                                     payload=json.dumps(payload, default=str)))
    if shield.decision != "ALLOW":
        shield_log.mark(user_id, body.upi_id, body.amount, "family_approved_paid" if approval is not None else "paid")
    if approval is not None:
        approval.status = "used"  # one approval pays once
        rows.append(approval)
    store.put(*rows)
    return {
        "id": row.id, "status": "success", "amount": body.amount, "payee_name": merchant, "upi_id": body.upi_id,
        "category": row.category, "paid_at": datetime.now(timezone.utc).isoformat(), "balance": acc.balance, "account": acc.name,
    }


class LimitBody(BaseModel):
    per_payment: float | None = Field(default=None, gt=0, le=100_000)  # None removes the limit


@router.get("/pay/{user_id}/limit")
def get_limit(user_id: str = Depends(payer)) -> dict:
    row = store.get(PayLimitRow, user_id)
    return {"per_payment": row.per_payment if row else None}


@router.put("/pay/{user_id}/limit")
def set_limit(body: LimitBody, user_id: str = Depends(resolve_user_id)) -> dict:
    if body.per_payment is None:
        store.delete(PayLimitRow, user_id)
    else:
        store.put(PayLimitRow(id=user_id, user_id=user_id, per_payment=body.per_payment))
    return {"per_payment": body.per_payment}


@router.get("/pay/{user_id}/reviews")
def reviews(limit: int = 5, user_id: str = Depends(payer)) -> list[dict]:
    """Newest first: payments the app refused (insufficient balance or over your limit), with the reason and impact."""
    import json

    rows = sorted(store.query(PaymentReviewRow, user_id=user_id), key=lambda r: r.created_at, reverse=True)[: max(1, min(limit, 20))]
    return [
        {"id": r.id, "payee_name": r.payee_name, "amount": r.amount, "status": r.status, "created_at": r.created_at.isoformat(),
         "review": json.loads(r.payload)}
        for r in rows
    ]


class StatusBody(BaseModel):
    status: str = Field(pattern=r"^(confirmed|reported)$")


@router.post("/pay/{user_id}/reviews/{review_id}/status")
def set_status(review_id: str, body: StatusBody, user_id: str = Depends(resolve_user_id)) -> dict:
    r = store.get(PaymentReviewRow, review_id)
    if r is None or r.user_id != user_id:
        raise HTTPException(404, "No such payment review")
    r.status = body.status
    rows: list = [r]
    t = store.get(TransactionRow, review_id)
    if t is not None and body.status == "reported":
        t.notes, t.review_status = "Reported by you as not authorised", "pending"
        rows.append(t)
    store.put(*rows)
    return {"id": r.id, "status": r.status}


@router.get("/pay/{user_id}/live")
def live(user_id: str = Depends(payer)) -> dict:
    """Changes whenever this user's data is written, on any server instance (shared marker in Firestore)."""
    return {"version": store.live_version(user_id)}


def _aware(d: datetime) -> datetime:
    return d if d.tzinfo else d.replace(tzinfo=timezone.utc)


class ContactBody(BaseModel):
    name: str = Field(min_length=1, max_length=40)
    relation: str = Field(default="", max_length=30)
    owner_name: str = Field(default="", max_length=40)
    elder_mode: bool = False
    threshold: float = Field(default=5000, gt=0, le=100_000)


def _contact_out(c: TrustedContactRow | None) -> dict | None:
    if c is None:
        return None
    return {"name": c.name, "relation": c.relation, "owner_name": c.owner_name, "elder_mode": c.elder_mode,
            "threshold": c.threshold, "token": c.token}


@router.get("/pay/{user_id}/trusted-contact")
def get_contact(user_id: str = Depends(resolve_user_id)) -> dict | None:
    """Website: the family member who approves held payments, with the secret link token to send them."""
    return _contact_out(_contact(user_id))


@router.put("/pay/{user_id}/trusted-contact")
def set_contact(body: ContactBody, user_id: str = Depends(resolve_user_id)) -> dict | None:
    c = _contact(user_id) or TrustedContactRow(id=user_id, user_id=user_id, name=body.name, token=secrets.token_urlsafe(12))
    c.name, c.relation, c.elder_mode, c.threshold = body.name.strip(), body.relation.strip(), body.elder_mode, body.threshold
    c.owner_name = body.owner_name.strip() or c.owner_name
    store.put(c)
    return _contact_out(c)


@router.delete("/pay/{user_id}/trusted-contact")
def remove_contact(user_id: str = Depends(resolve_user_id)) -> dict:
    store.delete(TrustedContactRow, user_id)
    return {"removed": True}


@router.post("/pay/{user_id}/approvals")
def ask_approval(body: PayBody, user_id: str = Depends(payer)) -> dict:
    """Phone: send a held payment to the trusted contact. Nothing is paid until they approve and the user enters the PIN."""
    shield = _shield(user_id, body)
    contact = _contact(user_id)
    if contact is None:
        raise HTTPException(404, "No trusted contact is set up. Add one on the FinPilot website.")
    row = PayApprovalRow(id=secrets.token_hex(8), user_id=user_id, payee_name=body.payee_name.strip(), upi_id=body.upi_id,
                         amount=body.amount, payload=json.dumps({"request": body.model_dump(), "shield": shield.model_dump()}))
    store.put(row)
    shield_log.mark(user_id, body.upi_id, body.amount, "sent_to_family")
    return {"id": row.id, "status": row.status, "contact": _public(contact)}


@router.get("/pay/{user_id}/approvals/{approval_id}")
def approval_status(approval_id: str, user_id: str = Depends(payer)) -> dict:
    row = store.get(PayApprovalRow, approval_id)
    if row is None or row.user_id != user_id:
        raise HTTPException(404, "No such approval request")
    return {"id": row.id, "status": row.status}


def _by_token(token: str) -> TrustedContactRow:
    rows = store.query(TrustedContactRow, token=token)
    if not rows:
        demo = next((u for u in DEMO_CONTACTS if token == f"{u}-family"), None)
        c = _contact(demo) if demo else None
        if c is None or c.token != token:
            raise HTTPException(404, "This approval link is no longer valid. Ask for a new one.")
        return c
    return rows[0]


def _approval_out(r: PayApprovalRow) -> dict:
    p = json.loads(r.payload)
    req = p.get("request", {})
    return {"id": r.id, "payee_name": r.payee_name, "upi_id": r.upi_id, "amount": r.amount, "status": r.status,
            "created_at": _aware(r.created_at).isoformat(), "shield": p.get("shield"), "context": req.get("context"), "note": req.get("note")}


@router.get("/guardian/{token}")
def guardian_inbox(token: str) -> dict:
    """The approver's page (opened from the link they were sent, no login): payments waiting for them, newest first."""
    c = _by_token(token)
    rows = sorted(store.query(PayApprovalRow, user_id=c.user_id), key=lambda r: _aware(r.created_at), reverse=True)
    return {"owner_name": c.owner_name or "Your family member", "name": c.name, "relation": c.relation,
            "pending": [_approval_out(r) for r in rows if r.status == "pending"],
            "recent": [_approval_out(r) for r in rows if r.status != "pending"][:5]}


class DecisionBody(BaseModel):
    decision: Literal["approve", "decline"]


@router.post("/guardian/{token}/approvals/{approval_id}")
def guardian_decide(approval_id: str, body: DecisionBody, token: str) -> dict:
    c = _by_token(token)
    row = store.get(PayApprovalRow, approval_id)
    if row is None or row.user_id != c.user_id:
        raise HTTPException(404, "No such approval request")
    if row.status != "pending":
        raise HTTPException(409, f"Already {row.status}.")
    row.status = "approved" if body.decision == "approve" else "declined"
    row.decided_at = datetime.now(timezone.utc)
    store.put(row)
    shield_log.mark(c.user_id, row.upi_id, row.amount, "family_approved" if row.status == "approved" else "family_declined")
    if row.status == "declined":  # counts as a scam stopped, like a cancel on the phone
        p = json.loads(row.payload)
        _record_prevented(c.user_id, PayBody(**p["request"]), ShieldResult(**p["shield"]), by=c.name)
    return {"id": row.id, "status": row.status}
