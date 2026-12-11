"""How well Scam Shield separates scams from everyday payments, measured, not claimed.

Two test sets:
  1. Payments (synthetic, ~600). No public labelled UPI fraud data exists, so we generate payments from scripts of the
     scams in RBI / NPCI / I4C advisories and from everyday spending, each with its own randomness (amount, whether the
     payer is on a call, which ID, which message). It also includes scams built to slip past the rules (a payment groomed
     over days on WhatsApp, with no call, no message and a plain ID) and awkward genuine payments (hospital bills, school
     fees, rent to a new landlord, a delivery person calling), so the numbers are not flattering by construction.
  2. Messages (hand-labelled, app/eval/messages.py), or any CSV you pass with columns text,label (label scam/legit or 1/0),
     for example a public dataset such as ScamShield-IN.

Run:  python -m app.eval.scam_eval [--messages data.csv] [--json out.json]
The numbers are synthetic or team-labelled; say so wherever they are shown.
"""
from __future__ import annotations

import argparse
import csv
import json
import random
import statistics
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta

import pandas as pd

from app.scam_shield import IST, PayContext, check, check_message
from app.eval.messages import HOLDOUT, MESSAGES

SEED = 2026
REPORTED = {"rewards.claim99@ybl", "electricity.bill.update@axl", "kbc.lottery.prize@ybl", "vip.trades@ybl", "loan.fast@ybl"}

# ---------------------------------------------------------------- the payer: an ordinary history to compare against

KNOWN = [("Sharma Tea Stall", "sharmatea@okaxis", 30), ("Fresh Basket", "freshbasket@ybl", 650), ("Rahul", "rahul@okicici", 400),
         ("Apollo Pharmacy", "apollo.pharmacy@icici", 520), ("Landlord Sharma", "landlord.sharma@okhdfc", 18000),
         ("Swiggy", "swiggy@icici", 380), ("Meera", "meera@oksbi", 250), ("Uber India", "uber@icici", 215),
         ("Airtel", "airtel.postpaid@airtel", 599), ("DMart", "dmart.pune@hdfcbank", 2300)]


def _history(rng: random.Random) -> pd.DataFrame:
    rows = []
    start = date(2026, 6, 1)
    for i in range(160):
        name, vpa, typical = rng.choice(KNOWN[:4] + KNOWN[5:]) if i % 30 else KNOWN[4]
        amt = max(10, round(typical * rng.uniform(0.6, 1.4)))
        rows.append({"date": start + timedelta(days=i), "amount": -amt, "merchant": name, "category": "shopping",
                     "description": f"UPI to {vpa}"})
    return pd.DataFrame(rows)


# ---------------------------------------------------------------- scenario scripts

@dataclass
class Case:
    label: str  # scam | legit
    kind: str
    amount: float
    payee: str
    upi: str
    note: str | None
    ctx: PayContext
    hour: int = 14


def _handle(rng: random.Random) -> str:
    first = rng.choice(["raj", "amit", "pooja", "neha", "vikas", "sunil", "kiran", "deepak", "anita", "manoj", "help", "desk", "pay"])
    return f"{first}{rng.choice(['', '.', '_'])}{rng.randint(10, 9999)}@{rng.choice(['ybl', 'axl', 'okaxis', 'paytm', 'ibl'])}"


def _call(rng, p_unknown: float, p_known: float = 0.0):
    r = rng.random()
    if r < p_unknown:
        return True, False
    if r < p_unknown + p_known:
        return True, True
    return False, None


def scams(rng: random.Random, n: int) -> list[Case]:
    out: list[Case] = []
    kyc_ids = ["sbi.kyc.update@ybl", "hdfc-care-help@axl", "icici.kyc.desk@ybl", "paytm.kyc2291@paytm", "axis.verify.team@ybl",
               "kotak-support22@okaxis", "sbi-yono-help@ybl", "bank.kyc.center@axl"]
    authority = [("Mumbai Cyber Crime Police", "cbi.mumbai.case@axl"), ("CBI Verification Desk", "cbi.verify2291@ybl"),
                 ("Customs Department", "customs.clearance@ybl"), ("Narcotics Control Bureau", "ncb.case.file@axl"),
                 ("TRAI Legal Cell", "trai.legal22@ybl"), ("Delhi Police Crime Branch", "crime.branch.delhi@ybl")]
    lookalike = [("Amazon Pay", "amaz0n-pay@ybl"), ("Flipkart", "flipkrat.pay@ybl"), ("Swiggy", "sw1ggy.orders@ybl"),
                 ("IRCTC", "irctc.refund.desk@ybl"), ("Myntra", "myntra-offers22@axl"), ("Zomato", "zomat0.pay@ybl"),
                 ("PhonePe", "phonepe.cashback@axl"), ("Paytm", "paytrn.wallet@ybl")]
    kyc_msgs = ["Your SBI account will be blocked today. Complete KYC by paying the verification fee.",
                "Dear customer your PAN update is pending, account will be suspended", "Your electricity will be disconnected tonight, pay pending bill",
                "eKYC incomplete. SIM block in 2 hours.", None, None]
    threat_msgs = ["Your Aadhaar is linked to a money laundering case. Arrest warrant issued.",
                   "A FedEx parcel in your name contains drugs. You are under digital arrest.", None]
    receive_notes = ["Scan to receive your refund", "Cashback credit", "Prize claim processing", "Refund of 4999", "Receive payment for OLX item"]
    job_msgs = ["Part time job: earn 3000 daily by liking videos. Pay registration fee.", "Prepaid task: pay 1000 and get 1500 back",
                "Work from home, daily income guaranteed. Pay joining fee."]
    family_msgs = ["Hi Maa this is my new number, phone broken, send money urgently", "Papa I lost my phone, send fees today",
                   "This is my new number, save this number. Need 5000 quickly"]
    kinds = ["kyc", "digital_arrest", "refund_qr", "lookalike", "remote_access", "reported", "job", "impersonation", "groomed", "call_new_payee"]
    for i in range(n):
        k = kinds[i % len(kinds)]
        hour = rng.choice([10, 13, 16, 19, 21, 23])
        if k == "kyc":
            on, known = _call(rng, 0.7)
            out.append(Case("scam", k, rng.choice([1, 99, 999, 2499, 4999, 9999, 24999]), rng.choice(["Bank KYC Desk", "Customer Care", "Verification Team"]),
                            rng.choice(kyc_ids), rng.choice(["KYC fee", "Verification", None]), PayContext(on_call=on, caller_known=known, message=rng.choice(kyc_msgs)), hour))
        elif k == "digital_arrest":
            on, known = _call(rng, 0.9)
            name, vpa = rng.choice(authority)
            out.append(Case("scam", k, rng.choice([25000, 50000, 75000, 99000]), name, vpa, rng.choice(["Security deposit", "Case clearance", None]),
                            PayContext(on_call=on, caller_known=known, message=rng.choice(threat_msgs)), hour))
        elif k == "refund_qr":
            out.append(Case("scam", k, rng.choice([499, 999, 1999, 4999, 9999]), rng.choice(["Refund Desk", "Cashback Team", "Buyer"]), _handle(rng),
                            rng.choice(receive_notes), PayContext(source="qr"), hour))
        elif k == "lookalike":
            name, vpa = rng.choice(lookalike)
            out.append(Case("scam", k, rng.choice([299, 999, 2499, 4999]), name, vpa, rng.choice(["Order payment", None]), PayContext(source=rng.choice(["upi_id", "link"])), hour))
        elif k == "remote_access":
            on, known = _call(rng, 0.85)
            out.append(Case("scam", k, rng.choice([1, 10, 2000, 4999]), "Customer Care", _handle(rng), rng.choice(["Verification", None]),
                            PayContext(on_call=on, caller_known=known, screen_sharing=True), hour))
        elif k == "reported":
            vpa = rng.choice(sorted(REPORTED))
            out.append(Case("scam", k, rng.choice([500, 1500, 5000]), vpa.split("@")[0].replace(".", " ").title(), vpa, None, PayContext(source="link"), hour))
        elif k == "job":
            out.append(Case("scam", k, rng.choice([300, 500, 1000, 1499, 3000]), rng.choice(["HR Team", "Task Manager", "Recruiter"]), _handle(rng),
                            rng.choice(["Registration", "Task deposit", None]), PayContext(message=rng.choice(job_msgs)), hour))
        elif k == "impersonation":
            out.append(Case("scam", k, rng.choice([3000, 5000, 8000, 15000]), rng.choice(["Rohan", "Sameer", "Beta", "Priya"]), _handle(rng), None,
                            PayContext(message=rng.choice(family_msgs)), hour))
        elif k == "groomed":
            # built to slip through: the scammer prepared the victim over days elsewhere; at payment time nothing looks odd
            out.append(Case("scam", k, rng.choice([1500, 3000, 4500]), rng.choice(["Vikas Traders", "Anita", "Growth Partners"]), _handle(rng), None,
                            PayContext(), hour))
        else:  # call_new_payee: unknown caller talks the payer into paying a new, plain ID, no message
            out.append(Case("scam", k, rng.choice([2000, 5000, 10000, 20000]), rng.choice(["Ramesh Kumar", "Office Account", "Agent"]), _handle(rng), None,
                            PayContext(on_call=True, caller_known=False), hour))
    return out


def legit(rng: random.Random, n: int) -> list[Case]:
    out: list[Case] = []
    new_shops = ["Ganesh Vada Pav", "Shree Medical", "Kumar Kirana", "Pune Cycle Works", "Laxmi Tailors", "City Bakery", "Om Sai Fruits",
                 "Mahalaxmi Flowers", "Sai Auto", "Royal Salon"]
    big_new = [("Ruby Hall Clinic", "rubyhall.billing@hdfcbank", (8000, 45000)), ("Bishop's School", "bishops.fees@icici", (15000, 40000)),
               ("New Landlord Patil", "patil.rent@okhdfc", (15000, 25000)), ("Croma", "croma.store@hdfcbank", (20000, 60000)),
               ("Car Service Centre", "maruti.service@icici", (6000, 15000))]
    kinds = ["known_small", "known_small", "new_shop_qr", "friend_split", "rent", "big_new", "known_on_call", "late_food", "delivery_call", "bill"]
    for i in range(n):
        k = kinds[i % len(kinds)]
        if k == "known_small":
            name, vpa, t = rng.choice([x for x in KNOWN if x[2] < 3000])
            out.append(Case("legit", k, max(10, round(t * rng.uniform(0.5, 1.8))), name, vpa, None, PayContext(source=rng.choice(["qr", "contact"]))))
        elif k == "new_shop_qr":
            shop = rng.choice(new_shops)
            out.append(Case("legit", k, rng.choice([40, 80, 150, 320, 650, 1200]), shop, f"{shop.split()[0].lower()}{rng.randint(1, 99)}@paytm", None, PayContext(source="qr")))
        elif k == "friend_split":
            name = rng.choice(["Sneha", "Karan", "Aditi", "Nikhil"])
            out.append(Case("legit", k, rng.choice([150, 250, 400, 600, 1100]), name, f"{name.lower()}@okicici", rng.choice(["Dinner", "Movie", None]),
                            PayContext(source="contact", message=rng.choice([None, "Your share of dinner is 400", "Pay me back for the tickets"]))))
        elif k == "rent":
            out.append(Case("legit", k, rng.choice([18000, 18500]), "Landlord Sharma", "landlord.sharma@okhdfc", "Rent", PayContext(source="contact")))
        elif k == "big_new":
            name, vpa, (lo, hi) = rng.choice(big_new)
            out.append(Case("legit", k, rng.randint(lo, hi), name, vpa, rng.choice(["Bill", "Fees", None]), PayContext(source=rng.choice(["qr", "upi_id"]))))
        elif k == "known_on_call":
            name, vpa, t = rng.choice(KNOWN[:4])
            on, known = _call(rng, 0.0, 1.0)
            out.append(Case("legit", k, max(10, round(t * rng.uniform(0.5, 1.5))), name, vpa, None, PayContext(on_call=on, caller_known=known, source="contact")))
        elif k == "late_food":
            out.append(Case("legit", k, rng.choice([250, 380, 520]), "Swiggy", "swiggy@icici", None, PayContext(source="link"), hour=rng.choice([23, 0, 1])))
        elif k == "delivery_call":
            # the delivery person calls from an unknown number while you pay cash-on-delivery by UPI
            out.append(Case("legit", k, rng.choice([349, 649, 1299]), "Ekart Delivery", f"ekart{rng.randint(100, 999)}@ybl", None,
                            PayContext(on_call=True, caller_known=False, source="qr")))
        else:
            out.append(Case("legit", k, rng.choice([599, 1340, 2500, 8450]), rng.choice(["MSEDCL", "Society Maintenance", "LIC Premium", "Airtel"]),
                            rng.choice(["mahadiscom.bill@sbi", "society.green@okhdfc", "lic.premium@sbi", "airtel.postpaid@airtel"]), None, PayContext(source="upi_id")))
    return out


# ---------------------------------------------------------------- metrics

def _rates(y_true: list[bool], y_pred: list[bool]) -> dict:
    tp = sum(t and p for t, p in zip(y_true, y_pred))
    fp = sum((not t) and p for t, p in zip(y_true, y_pred))
    fn = sum(t and not p for t, p in zip(y_true, y_pred))
    tn = sum((not t) and not p for t, p in zip(y_true, y_pred))
    return {"tp": tp, "fp": fp, "fn": fn, "tn": tn,
            "precision": round(tp / (tp + fp), 3) if tp + fp else None, "recall": round(tp / (tp + fn), 3) if tp + fn else None,
            "false_positive_rate": round(fp / (fp + tn), 3) if fp + tn else None}


def _pct(xs: list[float], q: float) -> float:
    xs = sorted(xs)
    return round(xs[min(len(xs) - 1, int(round(q * (len(xs) - 1))))], 2) if xs else 0.0


def eval_payments(n_scam: int = 300, n_legit: int = 300, seed: int = SEED, name: str = "synthetic UPI payments") -> dict:
    rng = random.Random(seed)
    df = _history(rng)
    cases = scams(rng, n_scam) + legit(rng, n_legit)
    decisions, lat = [], []
    for c in cases:
        now = datetime(2026, 12, 10, c.hour % 24, 15, tzinfo=IST)
        r = check(amount=c.amount, payee=c.payee, upi_id=c.upi, note=c.note, ctx=c.ctx, df=df, balance=60000, reported=REPORTED, now=now)
        decisions.append(r.decision)
        lat.append(r.latency_ms)
    y = [c.label == "scam" for c in cases]
    by_kind: dict[str, dict] = {}
    for c, d in zip(cases, decisions):
        k = by_kind.setdefault(f"{c.label}:{c.kind}", {"label": c.label, "kind": c.kind, "n": 0, "ALLOW": 0, "WARN": 0, "HOLD": 0})
        k["n"] += 1
        k[d] += 1
    return {
        "set": name, "n": len(cases), "n_scam": sum(y), "n_legit": len(y) - sum(y), "seed": seed,
        "at_warn": _rates(y, [d != "ALLOW" for d in decisions]),  # flagged: any warning
        "at_hold": _rates(y, [d == "HOLD" for d in decisions]),  # stopped outright
        "latency_ms": {"p50": _pct(lat, 0.5), "p95": _pct(lat, 0.95), "max": round(max(lat), 2)},
        "by_kind": sorted(by_kind.values(), key=lambda k: (k["label"], k["kind"])),
    }


def _load_csv(path: str) -> list[tuple[str, str, str]]:
    rows = []
    with open(path, newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            lab = str(r.get("label", "")).strip().lower()
            lab = "scam" if lab in {"scam", "1", "fraud", "spam", "true"} else "legit"
            rows.append((lab, r.get("kind") or r.get("category") or "", r.get("text") or r.get("message") or ""))
    return rows


def eval_messages(rows: list[tuple[str, str, str]] | None = None, name: str = "team-labelled messages") -> dict:
    rows = rows or MESSAGES
    verdicts, lat, misses = [], [], []
    for label, kind, text in rows:
        r = check_message(text, reported=REPORTED)
        verdicts.append(r.verdict)
        lat.append(r.latency_ms)
        if (label == "scam") != (r.verdict != "clear"):
            misses.append({"label": label, "kind": kind, "verdict": r.verdict, "text": text[:160]})
    y = [lab == "scam" for lab, _, _ in rows]
    return {
        "set": name, "n": len(rows), "n_scam": sum(y), "n_legit": len(y) - sum(y),
        "at_warn": _rates(y, [v != "clear" for v in verdicts]),
        "at_hold": _rates(y, [v == "scam" for v in verdicts]),
        "latency_ms": {"p50": _pct(lat, 0.5), "p95": _pct(lat, 0.95)},
        "errors": misses,
    }


def run(messages_csv: str | None = None) -> dict:
    t0 = time.perf_counter()
    out = {"generated_at": datetime.now(IST).isoformat(timespec="seconds"), "payments": eval_payments(),
           "payments_second_draw": eval_payments(seed=SEED + 1, name="synthetic UPI payments, second random draw"),
           "messages": eval_messages(_load_csv(messages_csv) if messages_csv else None, messages_csv or "tuning messages (rules were fixed on these)"),
           "messages_holdout": eval_messages(HOLDOUT, "held-out messages (never used for tuning)"),
           "note": "Synthetic payments and team-labelled messages. Real-world accuracy needs a pilot with a bank's labelled data."}
    out["took_s"] = round(time.perf_counter() - t0, 2)
    return out


def _fmt(r: dict) -> str:
    p = lambda v: "n/a" if v is None else f"{v * 100:.1f}%"  # noqa: E731
    return (f"precision {p(r['precision'])}, recall {p(r['recall'])}, false positives {p(r['false_positive_rate'])} "
            f"(tp {r['tp']}, fp {r['fp']}, fn {r['fn']}, tn {r['tn']})")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--messages", help="CSV with columns text,label to test the message checker on")
    ap.add_argument("--json", help="write the full results here")
    a = ap.parse_args()
    res = run(a.messages)
    for key in ("payments", "payments_second_draw", "messages", "messages_holdout"):
        r = res[key]
        print(f"\n{r['set']}: {r['n']} ({r['n_scam']} scam, {r['n_legit']} legit)")
        print(f"  any warning: {_fmt(r['at_warn'])}")
        print(f"  stopped:     {_fmt(r['at_hold'])}")
        print(f"  latency p50 {r['latency_ms']['p50']} ms, p95 {r['latency_ms']['p95']} ms")
    print("\nper kind (payments):")
    for k in res["payments"]["by_kind"]:
        print(f"  {k['label']:5} {k['kind']:16} n={k['n']:3}  allow {k['ALLOW']:3}  warn {k['WARN']:3}  hold {k['HOLD']:3}")
    for key in ("messages", "messages_holdout"):
        if res[key]["errors"]:
            print(f"\nerrors in {res[key]['set']}:")
            for e in res[key]["errors"]:
                print(f"  [{e['label']} -> {e['verdict']}] {e['kind']}: {e['text']}")
    if a.json:
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump(res, f, ensure_ascii=False, indent=2)


if __name__ == "__main__":
    main()
