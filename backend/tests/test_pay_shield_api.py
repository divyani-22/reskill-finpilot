"""Scam Shield over HTTP: the message checker, and family approval for held payments (enforced by the server)."""
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)
U = "demo-priya"
TOKEN = "demo-priya-family"  # Priya's demo trusted contact is Rishi
KYC = {
    "payee_name": "SBI KYC Desk", "upi_id": "sbi.kyc.help@ybl", "amount": 2499,
    "context": {"on_call": True, "caller_known": False, "message": "Your SBI KYC expires today, account will be blocked"},
}


def _pay(**extra):
    return client.post(f"/api/pay/{U}", json=KYC | extra)


def test_check_message_names_the_scam():
    r = client.post(f"/api/pay/{U}/check-message", json={"text": "Your SBI KYC expires today. Update at sbi-kyc-update.xyz or your account will be blocked"})
    assert r.status_code == 200
    body = r.json()
    assert body["verdict"] == "scam" and body["scam_type"]["key"] == "kyc"
    assert {"link_brand", "kw_kyc"} <= {x["code"] for x in body["reasons"]}
    assert all(set(x["text"]) == {"en", "hi", "mr"} for x in body["reasons"])


def test_check_message_reads_a_qr_and_offers_the_payee():
    r = client.post(f"/api/pay/{U}/check-message", json={"text": "upi://pay?pa=sharmatea@demo&pn=Sharma%20Tea%20Stall&am=40"}).json()
    assert r["verdict"] == "clear"
    assert r["target"] == {"upi_id": "sharmatea@demo", "name": "Sharma Tea Stall", "amount": 40.0, "note": None}


def test_hold_needs_the_trusted_contact():
    pre = client.post(f"/api/pay/{U}/precheck", json=KYC).json()
    assert pre["decision"] == "HOLD"
    assert pre["approval"] == {"required": True, "contact": {"name": "Rishi", "relation": "Husband"}}
    assert _pay(shield_ack="hold").status_code == 409  # acknowledging the warning is not enough

    ask = client.post(f"/api/pay/{U}/approvals", json=KYC).json()
    inbox = client.get(f"/api/guardian/{TOKEN}").json()
    assert inbox["owner_name"] == "Priya" and inbox["pending"][0]["id"] == ask["id"]
    assert inbox["pending"][0]["shield"]["decision"] == "HOLD"
    assert _pay(shield_ack="hold", approval_id=ask["id"]).status_code == 409  # still pending

    assert client.post(f"/api/guardian/{TOKEN}/approvals/{ask['id']}", json={"decision": "approve"}).json()["status"] == "approved"
    assert client.get(f"/api/pay/{U}/approvals/{ask['id']}").json()["status"] == "approved"
    assert _pay(shield_ack="hold", approval_id=ask["id"], amount=9999).status_code == 409  # approval is for this amount only
    ok = _pay(shield_ack="hold", approval_id=ask["id"])
    assert ok.status_code == 200, ok.text
    assert _pay(shield_ack="hold", approval_id=ask["id"]).status_code == 409  # and pays once


def test_decline_counts_as_a_scam_stopped():
    before = client.get(f"/api/pay/{U}/shield/stats").json()["prevented"]
    ask = client.post(f"/api/pay/{U}/approvals", json=KYC).json()
    assert client.post(f"/api/guardian/{TOKEN}/approvals/{ask['id']}", json={"decision": "decline"}).json()["status"] == "declined"
    assert client.get(f"/api/pay/{U}/approvals/{ask['id']}").json()["status"] == "declined"
    assert client.get(f"/api/pay/{U}/shield/stats").json()["prevented"] == before + 1
    assert client.post(f"/api/guardian/{TOKEN}/approvals/{ask['id']}", json={"decision": "approve"}).status_code == 409


def test_bad_token_is_refused():
    assert client.get("/api/guardian/not-a-real-token").status_code == 404


def test_elder_mode_asks_before_big_payments():
    contact = client.get(f"/api/pay/{U}/trusted-contact").json()
    try:
        client.put(f"/api/pay/{U}/trusted-contact", json={"name": "Rishi", "relation": "Husband", "elder_mode": True, "threshold": 1000})
        friend = {"payee_name": "Meera", "upi_id": "meera@demo", "amount": 1500, "context": {"source": "contact"}}
        pre = client.post(f"/api/pay/{U}/precheck", json=friend).json()
        assert pre["decision"] == "WARN" and pre["scam_type"]["key"] == "elder_limit" and pre["approval"]["required"]
        small = client.post(f"/api/pay/{U}/precheck", json=friend | {"amount": 200}).json()
        assert small["decision"] == "ALLOW" and not small["approval"]["required"]
    finally:
        client.put(f"/api/pay/{U}/trusted-contact", json={k: contact[k] for k in ("name", "relation", "elder_mode", "threshold")})


# ---------------------------------------------------------------- bank / wallet API and console

KEY = {"X-Api-Key": "fp_demo_key"}


def test_api_needs_a_key():
    assert client.post("/api/v1/assess", json={"amount": 10, "payee_name": "x", "upi_id": "x@ybl"}).status_code == 401
    assert client.get("/api/console/summary", headers={"X-Api-Key": "wrong"}).status_code == 401


def test_api_assess_holds_a_scam_and_allows_a_regular():
    scam = client.post("/api/v1/assess", headers=KEY, json={
        "payer_ref": "cust-001", "amount": 9999, "payee_name": "SBI KYC Desk", "upi_id": "sbi-kyc-update@ybl",
        "context": {"on_call": True, "caller_known": False}, "known_payees": ["sharmatea@okaxis"], "usual_amount": 400, "balance": 30000}).json()
    assert scam["decision"] == "HOLD" and scam["assessment_id"] and set(scam["reasons"][0]["text"]) == {"en", "hi", "mr"}
    regular = client.post("/api/v1/assess", headers=KEY, json={
        "payer_ref": "cust-001", "amount": 40, "payee_name": "Sharma Tea", "upi_id": "sharmatea@okaxis",
        "known_payees": ["sharmatea@okaxis"], "usual_amount": 400, "balance": 30000}).json()
    assert regular["decision"] == "ALLOW"


def test_console_feed_and_mule_marking():
    s = client.get("/api/console/summary", headers=KEY).json()
    assert s["totals"]["checked"] >= 2 and s["totals"]["api"] >= 2
    assert any(f["payer"] == "cust-001" and f["decision"] == "HOLD" for f in s["feed"])
    assert s["latency_ms"]["p95"] < 50
    client.post("/api/console/report", headers=KEY, json={"upi_id": "mule.account77@ybl"})
    r = client.post("/api/v1/assess", headers=KEY, json={"amount": 500, "payee_name": "Mule", "upi_id": "mule.account77@ybl"}).json()
    assert r["decision"] == "HOLD" and r["scam_type"]["key"] == "reported"


def test_console_accuracy_runs_the_evaluation():
    a = client.get("/api/console/accuracy", headers=KEY).json()
    assert {"payments", "messages", "messages_holdout"} <= set(a)
    assert a["payments"]["n"] == 600 and a["payments"]["at_hold"]["false_positive_rate"] is not None
