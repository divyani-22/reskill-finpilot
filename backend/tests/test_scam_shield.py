"""Scam Shield is pure: these run without Firestore (python -m pytest backend/tests/test_scam_shield.py --noconftest)."""
from datetime import date, datetime, timedelta

import pandas as pd
import pytest

from app.scam_shield import IST, PayContext, brand_imitated, check

NOON = datetime(2026, 12, 10, 12, 0, tzinfo=IST)


def _history() -> pd.DataFrame:
    rows = []
    for i in range(30):
        d = date(2026, 11, 1) + timedelta(days=i)
        rows.append({"date": d, "amount": -250.0, "merchant": "Fresh Basket", "category": "groceries", "description": "UPI to freshbasket@demo"})
        rows.append({"date": d, "amount": -20.0, "merchant": "Sharma Tea Stall", "category": "dining", "description": "UPI to sharmatea@demo"})
    rows.append({"date": date(2026, 11, 2), "amount": 60000.0, "merchant": "Salary", "category": "income", "description": "Salary"})
    return pd.DataFrame(rows)


def run(amount, payee, upi, note=None, **ctx):
    return check(amount=amount, payee=payee, upi_id=upi, note=note, ctx=PayContext(**ctx), df=_history(), balance=80000, now=NOON)


def test_everyday_payment_goes_straight_through():
    r = run(20, "Sharma Tea Stall", "sharmatea@demo")
    assert r.decision == "ALLOW" and r.reasons == [] and r.scam_type.key == "safe"


def test_small_first_payment_is_not_interrupted():
    assert run(150, "Ravi Auto", "ravi.auto@okaxis").decision == "ALLOW"


def test_kyc_call_scam_is_held():
    r = run(9999, "SBI KYC Helpdesk", "sbi-kyc-update@ybl", note="KYC pending, account will be blocked", on_call=True, caller_known=False)
    assert r.decision == "HOLD" and r.scam_type.key == "kyc"
    codes = [x.code for x in r.reasons]
    assert "lookalike_brand" in codes and "on_call_unknown" in codes and "kw_kyc" in codes


def test_digital_arrest_is_held_and_named():
    r = run(50000, "Mumbai Cyber Crime Police", "cbi.mumbai.case@axl", note="arrest warrant, pay security deposit", on_call=True, caller_known=False)
    assert r.decision == "HOLD" and r.scam_type.key == "digital_arrest"


def test_refund_qr_is_held_even_without_a_call():
    r = run(4999, "Refund Desk", "refund.desk2291@ybl", note="Scan to receive your refund of 4999", source="qr")
    assert r.decision == "HOLD" and r.scam_type.key == "refund"


def test_lookalike_merchant_ids():
    assert brand_imitated("amaz0n-refund@ybl") == "Amazon"
    assert brand_imitated("flipkrat@ybl") == "Flipkart"
    assert brand_imitated("sbi.care@okhdfc") == "SBI"
    for fine in ("police.station@ybl", "alice@okaxis", "swiggy.instamart@icici", "jiomart@jio", "public.store@ybl"):
        assert brand_imitated(fine) is None, fine


def test_lookalike_of_a_payee_you_know():
    r = run(3000, "Fresh Basket", "freshbaskett@demo")
    assert "lookalike_payee" in [x.code for x in r.reasons] and r.decision in ("WARN", "HOLD")


def test_screen_sharing_to_new_payee_is_always_held():
    r = run(500, "Ankit", "ankit77@ybl", screen_sharing=True)
    assert r.decision == "HOLD" and r.scam_type.key == "remote_access"


def test_reported_id_is_always_held():
    r = check(amount=100, payee="X", upi_id="bad@ybl", note=None, ctx=PayContext(), df=_history(), balance=80000,
              reported={"bad@ybl"}, now=NOON)
    assert r.decision == "HOLD" and r.scam_type.key == "reported"


def test_call_with_a_saved_contact_does_not_interrupt_paying_a_friend():
    assert run(500, "Aarav", "aarav@demo", on_call=True, caller_known=True).decision == "ALLOW"


def test_call_with_known_contact_and_known_payee_is_allowed():
    assert run(250, "Fresh Basket", "freshbasket@demo", on_call=True, caller_known=True).decision == "ALLOW"


@pytest.mark.parametrize("lang", ["en", "hi", "mr"])
def test_every_reason_is_written_in_every_language(lang):
    r = run(50000, "Mumbai Cyber Crime Police", "cbi.mumbai.case@axl", note="arrest warrant refund kyc task",
            on_call=True, caller_known=False, screen_sharing=True)
    assert r.scam_type.title[lang] and r.scam_type.advice[lang]
    for reason in r.reasons:
        assert reason.text[lang] and "{" not in reason.text[lang]


def test_fast_enough_for_the_payment_path():
    assert run(9999, "SBI KYC", "sbi-kyc@ybl", on_call=True).latency_ms < 50


# ---------------------------------------------------------------- message / link / QR checker

from app.scam_shield import check_message, link_brand  # noqa: E402


def _msg(text, **kw):
    r = check_message(text, **kw)
    return r.verdict, r.scam_type.key, {x.code for x in r.reasons}


def test_message_kyc_sms_with_fake_link():
    v, kind, codes = _msg("Dear customer your SBI KYC expires today. Update at sbi-kyc-update.xyz or your account will be blocked")
    assert v == "scam" and kind == "kyc" and {"link_brand", "kw_kyc", "kw_urgent"} <= codes


def test_message_refund_qr_is_read_from_the_uri():
    r = check_message("upi://pay?pa=amaz0n.refund@ybl&pn=Amazon%20Refund&am=4999&tn=Refund%20credit")
    assert r.verdict == "scam" and r.scam_type.key == "refund"
    assert r.target and r.target.upi_id == "amaz0n.refund@ybl" and r.target.amount == 4999


def test_message_scam_types():
    assert _msg("Mumbai Crime Branch: parcel with drugs in your name. Pay to cbi.verification@axl immediately or face digital arrest")[1] == "digital_arrest"
    assert _msg("Hi Maa, this is my new number, phone broken. Send 8000 urgently to rohan.help22@ybl")[1] == "impersonation"
    assert _msg("Part time job! Earn 3000 daily by liking videos. Pay 500 registration to taskhr@ybl")[:2] == ("scam", "job")
    assert _msg("Download support app from http://hdfc-help.top/support.apk")[1] == "remote_access"
    assert _msg("Share the OTP you received to complete your refund")[0] == "scam"
    assert _msg("rewards.claim99@ybl", reported={"rewards.claim99@ybl"})[1] == "reported"


def test_message_everyday_texts_are_clear():
    for text in ("Dinner was 1,200 total, your share is 400. Send to rahul@demo",
                 "Your Amazon order has shipped. Track at https://www.amazon.in/orders. Mail me at ravi@gmail.com",
                 "upi://pay?pa=sharmatea@demo&pn=Sharma%20Tea%20Stall&am=40"):
        assert _msg(text)[0] == "clear", text
    r = check_message("Mail ravi@gmail.com about the trip")
    assert r.upi_ids == []  # an email address is not a UPI ID


def test_link_brand_only_flags_fakes():
    assert link_brand("https://sbi-kyc-update.xyz/x") == "SBI"
    assert link_brand("hdfcbank.verify-now.com") == "HDFC Bank"
    assert link_brand("flipkrat-offers.in") == "Flipkart"
    for real in ("https://www.onlinesbi.sbi", "https://www.amazon.in/orders", "https://www.hdfcbank.com", "https://incometax.gov.in", "policebharti.in"):
        assert link_brand(real) is None, real


def test_message_reasons_in_three_languages():
    r = check_message("Your electricity will be disconnected tonight. Install this app bit.ly/xyz-bill. Share the OTP.")
    assert r.reasons and all(set(x.text) == {"en", "hi", "mr"} and all(x.text.values()) for x in r.reasons)
    assert all(set(r.scam_type.title) == {"en", "hi", "mr"} for _ in [0])
