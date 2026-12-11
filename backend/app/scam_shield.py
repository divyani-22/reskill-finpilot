"""Scam Shield: decides, before the UPI PIN is entered, whether a payment should go ahead, and says why.

Pure and deterministic: rules over the payment, the moment it is made in (an active call, screen sharing, the
message that came with it) and the user's own history. No model and no network, so a decision takes a few
milliseconds, works offline and is the same every time. Every reason shown to the user comes from a rule here, in
English, Hindi and Marathi written in advance, so nothing in a warning can be invented by an AI.

Decision: ALLOW (go straight to the PIN), WARN (show the reasons, the user may continue) or HOLD (stop; the user
must cancel, or confirm that nobody is telling them to pay).
"""
from __future__ import annotations

import re
import time
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from typing import Literal

import pandas as pd
from pydantic import BaseModel

IST = timezone(timedelta(hours=5, minutes=30))
Lang = Literal["en", "hi", "mr"]
Decision = Literal["ALLOW", "WARN", "HOLD"]

WARN_AT = 30
HOLD_AT = 60
_NON_SPEND = {"income", "transfer", "credit_card_payment", "investment_sip"}


# ---------------------------------------------------------------- inputs and outputs

class PayContext(BaseModel):
    """What the phone knows about the moment of payment. In a real wallet the OS supplies these; the demo app simulates them."""

    on_call: bool = False
    caller_known: bool | None = None  # None: not on a call, or unknown whether the number is saved
    screen_sharing: bool = False
    source: Literal["qr", "upi_id", "contact", "link", "collect"] = "upi_id"
    message: str | None = None  # SMS / WhatsApp text that led to this payment, if the user pasted or shared it


class Reason(BaseModel):
    code: str
    weight: int
    text: dict[str, str]  # lang -> sentence


class ScamType(BaseModel):
    key: str
    title: dict[str, str]
    advice: dict[str, str]


class ShieldResult(BaseModel):
    decision: Decision
    score: int
    scam_type: ScamType
    reasons: list[Reason]
    latency_ms: float
    checked: list[str]  # every signal that was evaluated, for transparency


# ---------------------------------------------------------------- word lists

BRANDS = {
    "amazon": "Amazon", "flipkart": "Flipkart", "paytm": "Paytm", "phonepe": "PhonePe", "googlepay": "Google Pay",
    "gpay": "Google Pay", "sbi": "SBI", "hdfc": "HDFC Bank", "icici": "ICICI Bank", "axis": "Axis Bank",
    "kotak": "Kotak Bank", "irctc": "IRCTC", "swiggy": "Swiggy", "zomato": "Zomato", "airtel": "Airtel",
    "jio": "Jio", "lic": "LIC", "epfo": "EPFO", "incometax": "Income Tax", "uidai": "UIDAI", "npci": "NPCI",
    "rbi": "RBI", "myntra": "Myntra", "meesho": "Meesho", "bescom": "BESCOM", "msedcl": "MSEDCL", "mahavitaran": "Mahavitaran",
}
_SHORT_BRANDS = {"sbi", "lic", "rbi", "jio", "gpay", "hdfc", "npci", "epfo", "axis"}  # too short for fuzzy matching
_SUPPORT_WORDS = ("refund", "care", "support", "help", "kyc", "reward", "cashback", "verify", "official", "desk",
                  "service", "claim", "update", "helpline", "customer", "bonus", "gift", "prize", "office")
_AUTHORITY_WORDS = ("police", "cbi", "crime", "cyber cell", "customs", "narcotics", "court", "income tax",
                    "enforcement", "trai", "rbi", "government", "ministry")
_HOMOGLYPHS = str.maketrans({"0": "o", "1": "l", "3": "e", "4": "a", "5": "s", "7": "t", "8": "b", "$": "s", "!": "i"})

KEYWORDS: dict[str, tuple[str, ...]] = {
    "receive": ("refund", "cashback", "cash back", "prize", "lottery", "you won", "you have won", "winner", "reward",
                "receive money", "to receive", "credited", "claim", "paisa milega", "inaam", "inam", "lucky draw"),
    "kyc": ("kyc", "blocked", "will be blocked", "suspend", "freeze", "frozen", "pan update", "pan card", "aadhaar",
            "aadhar", "deactivat", "verify your account", "electricity", "bijli", "disconnect", "sim block"),
    "threat": ("police", "cbi", "crime branch", "narcotics", "customs", "arrest", "warrant", "court", "enforcement directorate",
               "trai", "fedex", "parcel", "drugs", "money laundering", "digital arrest", "cyber cell"),
    "job": ("task", "part time", "part-time", "work from home", "earn", "daily income", "like videos", "rating",
            "guaranteed return", "double your", "trading tips", "investment plan"),
}


# ---------------------------------------------------------------- texts (written in advance, never generated)

T: dict[str, dict[str, str]] = {
    "reported": {
        "en": "{upi} has been reported as a scam account by other FinPilot users.",
        "hi": "{upi} को दूसरे FinPilot उपयोगकर्ताओं ने धोखाधड़ी वाले खाते के रूप में रिपोर्ट किया है।",
        "mr": "{upi} हे खाते इतर FinPilot वापरकर्त्यांनी फसवणुकीचे खाते म्हणून नोंदवले आहे.",
    },
    "lookalike_brand": {
        "en": "This UPI ID imitates {brand}, but it is not {brand}'s real ID. Fake look-alike IDs are a common trick.",
        "hi": "यह UPI ID {brand} की नकल करती है, लेकिन यह {brand} की असली ID नहीं है। नकली मिलती-जुलती ID एक आम चाल है।",
        "mr": "हा UPI ID {brand} ची नक्कल करतो, पण तो {brand} चा खरा ID नाही. खोटे सारखे दिसणारे ID ही एक सामान्य युक्ती आहे.",
    },
    "lookalike_payee": {
        "en": "This ID looks almost like {similar}, which you have paid before, but it is a different account.",
        "hi": "यह ID लगभग {similar} जैसी दिखती है, जिसे आपने पहले पैसे भेजे हैं, लेकिन यह एक अलग खाता है।",
        "mr": "हा ID जवळजवळ {similar} सारखा दिसतो, ज्याला तुम्ही आधी पैसे पाठवले आहेत, पण हे वेगळे खाते आहे.",
    },
    "official_sounding": {
        "en": "The payee calls itself '{payee}'. Banks, police and government offices never ask you to pay a personal UPI ID.",
        "hi": "पैसे लेने वाला खुद को '{payee}' बताता है। बैंक, पुलिस और सरकारी दफ़्तर कभी किसी निजी UPI ID पर पैसे भेजने को नहीं कहते।",
        "mr": "पैसे घेणारा स्वतःला '{payee}' म्हणवतो. बँक, पोलीस आणि सरकारी कार्यालये कधीही खाजगी UPI ID वर पैसे पाठवायला सांगत नाहीत.",
    },
    "kw_receive": {
        "en": "The message talks about you getting money (\"{word}\"). You never need to pay or enter your UPI PIN to receive money.",
        "hi": "संदेश में आपको पैसे मिलने की बात है (\"{word}\")। पैसे पाने के लिए आपको कभी भुगतान करने या UPI PIN डालने की ज़रूरत नहीं होती।",
        "mr": "संदेशात तुम्हाला पैसे मिळण्याबद्दल सांगितले आहे (\"{word}\"). पैसे मिळवण्यासाठी तुम्हाला कधीही पैसे भरावे लागत नाहीत किंवा UPI PIN टाकावा लागत नाही.",
    },
    "kw_threat": {
        "en": "The message mentions \"{word}\". Real police or officials never demand money over UPI or a call. This is how 'digital arrest' scams work.",
        "hi": "संदेश में \"{word}\" का ज़िक्र है। असली पुलिस या अधिकारी कभी UPI या फ़ोन पर पैसे नहीं माँगते। 'डिजिटल अरेस्ट' ठगी ऐसे ही होती है।",
        "mr": "संदेशात \"{word}\" चा उल्लेख आहे. खरे पोलीस किंवा अधिकारी कधीही UPI किंवा फोनवर पैसे मागत नाहीत. 'डिजिटल अरेस्ट' फसवणूक अशीच होते.",
    },
    "kw_kyc": {
        "en": "The message warns about \"{word}\". Banks never ask you to pay to update KYC or to unblock an account.",
        "hi": "संदेश में \"{word}\" की चेतावनी है। बैंक KYC अपडेट करने या खाता चालू करने के लिए कभी पैसे नहीं माँगते।",
        "mr": "संदेशात \"{word}\" बद्दल इशारा आहे. KYC अपडेट करण्यासाठी किंवा खाते सुरू करण्यासाठी बँक कधीही पैसे मागत नाही.",
    },
    "kw_job": {
        "en": "The message promises earnings (\"{word}\"). Paying first to get a job or task income is a known scam.",
        "hi": "संदेश में कमाई का वादा है (\"{word}\")। नौकरी या टास्क की कमाई के लिए पहले पैसे भरवाना एक जानी-मानी ठगी है।",
        "mr": "संदेशात कमाईचे आश्वासन आहे (\"{word}\"). नोकरी किंवा टास्कच्या कमाईसाठी आधी पैसे भरायला लावणे ही ओळखीची फसवणूक आहे.",
    },
    "on_call_unknown": {
        "en": "You are on a call with an unknown number right now. Scammers keep people on the phone and talk them through the payment.",
        "hi": "आप अभी एक अनजान नंबर से कॉल पर हैं। ठग लोगों को फ़ोन पर रोककर भुगतान करवाते हैं।",
        "mr": "तुम्ही आत्ता एका अनोळखी नंबरशी कॉलवर आहात. फसवणूक करणारे लोकांना फोनवर ठेवून पैसे पाठवायला लावतात.",
    },
    "on_call": {
        "en": "You are on a phone call while paying. If someone on the call is asking you to pay, hang up first.",
        "hi": "आप भुगतान करते समय फ़ोन कॉल पर हैं। अगर कॉल पर कोई आपसे पैसे भेजने को कह रहा है, तो पहले कॉल काटें।",
        "mr": "पैसे पाठवताना तुम्ही फोन कॉलवर आहात. कॉलवरील कोणी तुम्हाला पैसे पाठवायला सांगत असेल, तर आधी कॉल बंद करा.",
    },
    "screen_share": {
        "en": "Your screen is being shared. The other person can see your PIN and OTPs. Stop sharing before you pay.",
        "hi": "आपकी स्क्रीन शेयर हो रही है। सामने वाला आपका PIN और OTP देख सकता है। भुगतान से पहले शेयरिंग बंद करें।",
        "mr": "तुमची स्क्रीन शेअर होत आहे. समोरची व्यक्ती तुमचा PIN आणि OTP पाहू शकते. पैसे पाठवण्याआधी शेअरिंग बंद करा.",
    },
    "new_payee": {
        "en": "You have never paid {payee} before.",
        "hi": "आपने {payee} को पहले कभी पैसे नहीं भेजे हैं।",
        "mr": "तुम्ही {payee} ला यापूर्वी कधीही पैसे पाठवलेले नाहीत.",
    },
    "amount_unusual": {
        "en": "{amount} is {mult}x your usual payment.",
        "hi": "{amount} आपके सामान्य भुगतान का {mult} गुना है।",
        "mr": "{amount} ही रक्कम तुमच्या नेहमीच्या पेमेंटच्या {mult} पट आहे.",
    },
    "drains_balance": {
        "en": "This payment would use {pct}% of your balance.",
        "hi": "यह भुगतान आपके बैलेंस का {pct}% खर्च कर देगा।",
        "mr": "या पेमेंटमुळे तुमच्या शिलकीतील {pct}% रक्कम जाईल.",
    },
    "late_night": {
        "en": "It is late at night ({time}). Scammers often strike when people are tired and alone.",
        "hi": "रात काफ़ी हो चुकी है ({time})। ठग अक्सर तब निशाना बनाते हैं जब लोग थके और अकेले होते हैं।",
        "mr": "रात्र झाली आहे ({time}). लोक थकलेले आणि एकटे असताना फसवणूक करणारे अनेकदा हल्ला करतात.",
    },
}

SCAM_TYPES: dict[str, tuple[dict[str, str], dict[str, str]]] = {
    "digital_arrest": (
        {"en": "Looks like a 'digital arrest' scam", "hi": "यह 'डिजिटल अरेस्ट' ठगी लगती है", "mr": "ही 'डिजिटल अरेस्ट' फसवणूक वाटते"},
        {"en": "Hang up. Police never arrest anyone over a video call or ask for money. Call 1930 to report it.",
         "hi": "कॉल काट दें। पुलिस कभी वीडियो कॉल पर गिरफ़्तारी नहीं करती और न पैसे माँगती है। रिपोर्ट करने के लिए 1930 पर कॉल करें।",
         "mr": "कॉल बंद करा. पोलीस कधीही व्हिडिओ कॉलवर अटक करत नाहीत किंवा पैसे मागत नाहीत. तक्रार करण्यासाठी 1930 वर कॉल करा."},
    ),
    "remote_access": (
        {"en": "Someone may be controlling your phone", "hi": "हो सकता है कोई आपका फ़ोन चला रहा हो", "mr": "कोणीतरी तुमचा फोन चालवत असू शकते"},
        {"en": "Stop screen sharing and remove apps like AnyDesk that a caller asked you to install.",
         "hi": "स्क्रीन शेयरिंग बंद करें और कॉल करने वाले के कहने पर डाले गए AnyDesk जैसे ऐप हटा दें।",
         "mr": "स्क्रीन शेअरिंग बंद करा आणि कॉलरने सांगितल्यावर टाकलेले AnyDesk सारखे ॲप काढून टाका."},
    ),
    "kyc": (
        {"en": "Looks like a fake KYC or bank-call scam", "hi": "यह नकली KYC या बैंक कॉल वाली ठगी लगती है", "mr": "ही खोटी KYC किंवा बँक कॉलची फसवणूक वाटते"},
        {"en": "Hang up and call the number printed on your bank card or passbook yourself.",
         "hi": "कॉल काटें और अपने बैंक कार्ड या पासबुक पर छपे नंबर पर खुद कॉल करें।",
         "mr": "कॉल बंद करा आणि तुमच्या बँक कार्ड किंवा पासबुकवर छापलेल्या नंबरवर स्वतः कॉल करा."},
    ),
    "refund": (
        {"en": "Looks like a refund or prize scam", "hi": "यह रिफ़ंड या इनाम वाली ठगी लगती है", "mr": "ही रिफंड किंवा बक्षिसाची फसवणूक वाटते"},
        {"en": "Do not pay. Money you are owed reaches your account without your PIN.",
         "hi": "भुगतान न करें। आपको मिलने वाला पैसा बिना PIN डाले आपके खाते में आता है।",
         "mr": "पैसे पाठवू नका. तुम्हाला मिळणारे पैसे PIN न टाकता तुमच्या खात्यात येतात."},
    ),
    "job": (
        {"en": "Looks like a job or task scam", "hi": "यह नौकरी या टास्क वाली ठगी लगती है", "mr": "ही नोकरी किंवा टास्कची फसवणूक वाटते"},
        {"en": "Real jobs never ask you to pay before you earn.",
         "hi": "असली नौकरी में कमाने से पहले पैसे नहीं भरने पड़ते।",
         "mr": "खऱ्या नोकरीत कमाईआधी पैसे भरावे लागत नाहीत."},
    ),
    "lookalike": (
        {"en": "Looks like a fake look-alike ID", "hi": "यह नकली मिलती-जुलती ID लगती है", "mr": "हा खोटा सारखा दिसणारा ID वाटतो"},
        {"en": "Pay only through the company's official app or website, or the ID you have used before.",
         "hi": "सिर्फ़ कंपनी के आधिकारिक ऐप या वेबसाइट से, या पहले इस्तेमाल की गई ID पर ही भुगतान करें।",
         "mr": "फक्त कंपनीच्या अधिकृत ॲप किंवा वेबसाइटवरून, किंवा आधी वापरलेल्या ID वरच पैसे भरा."},
    ),
    "reported": (
        {"en": "This account has been reported for fraud", "hi": "इस खाते की धोखाधड़ी के लिए रिपोर्ट हुई है", "mr": "या खात्याची फसवणुकीसाठी तक्रार झाली आहे"},
        {"en": "Do not pay this ID. If you already paid, call 1930 straight away.",
         "hi": "इस ID पर भुगतान न करें। अगर पहले ही भुगतान कर दिया है, तो तुरंत 1930 पर कॉल करें।",
         "mr": "या ID वर पैसे पाठवू नका. आधीच पाठवले असल्यास लगेच 1930 वर कॉल करा."},
    ),
    "call_pressure": (
        {"en": "Someone on a call may be pressuring you", "hi": "कॉल पर कोई आप पर दबाव डाल रहा हो सकता है", "mr": "कॉलवरील कोणीतरी तुमच्यावर दबाव आणत असू शकते"},
        {"en": "Hang up, wait 10 minutes and ask someone you trust before you pay.",
         "hi": "कॉल काटें, 10 मिनट रुकें और भुगतान से पहले किसी भरोसेमंद व्यक्ति से पूछें।",
         "mr": "कॉल बंद करा, 10 मिनिटे थांबा आणि पैसे पाठवण्याआधी विश्वासू व्यक्तीला विचारा."},
    ),
    "unusual": (
        {"en": "This payment is unusual for you", "hi": "यह भुगतान आपके लिए असामान्य है", "mr": "हे पेमेंट तुमच्यासाठी असामान्य आहे"},
        {"en": "Check the name and the amount carefully before you pay.",
         "hi": "भुगतान से पहले नाम और रकम ध्यान से जाँच लें।",
         "mr": "पैसे पाठवण्याआधी नाव आणि रक्कम नीट तपासा."},
    ),
    "safe": (
        {"en": "No scam signs found", "hi": "ठगी के कोई संकेत नहीं मिले", "mr": "फसवणुकीची कोणतीही चिन्हे आढळली नाहीत"},
        {"en": "", "hi": "", "mr": ""},
    ),
}


# ---------------------------------------------------------------- helpers

def _inr(v: float) -> str:
    return f"₹{v:,.0f}"


def _fill(key: str, **kw) -> dict[str, str]:
    return {lang: s.format(**kw) for lang, s in T[key].items()}


def _edit_distance(a: str, b: str) -> int:
    if abs(len(a) - len(b)) > 2:
        return 3
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def _tokens(s: str) -> list[str]:
    return [t for t in re.split(r"[^a-z]+", s) if t]


def brand_imitated(upi_id: str, payee_name: str = "") -> str | None:
    """The brand a UPI ID pretends to be, if it looks like one: a digit-for-letter swap (amaz0n), a misspelling
    (flipkrat) or a brand name padded with words like refund / care / kyc (sbi-kyc-update)."""
    handle = upi_id.split("@")[0].lower()
    plain = handle.translate(_HOMOGLYPHS)
    swapped = plain != handle
    letters = re.sub(r"[^a-z]", "", plain)
    toks = _tokens(plain)
    for key, name in BRANDS.items():
        # short names (sbi, lic) hide inside ordinary words (police, alice), so they must start a word
        present = any(t.startswith(key) for t in toks) if key in _SHORT_BRANDS else key in letters
        if present:
            padded = any(w in letters for w in _SUPPORT_WORDS) or bool(re.search(r"\d", handle))
            if swapped and key not in re.sub(r"[^a-z]", "", handle):
                return name  # the brand only appears after undoing a digit swap: amaz0n
            if padded:
                return name
    for tok in toks:
        for key, name in BRANDS.items():
            if key in _SHORT_BRANDS or len(tok) < 5 or tok == key:
                continue
            if _edit_distance(tok, key) == 1 or (len(key) >= 7 and _edit_distance(tok, key) == 2):
                return name
            if sorted(tok) == sorted(key) and tok != key:  # transposed letters: flipkrat
                return name
    return None


def _official_sounding(payee_name: str, upi_id: str) -> str | None:
    """'authority' for a payee posing as police or government, 'brand' for a bank or company 'helpdesk'."""
    text = f"{payee_name} {upi_id.split('@')[0]}".lower().replace("-", " ").replace(".", " ").replace("_", " ")
    if any(re.search(rf"\b{re.escape(w)}", text) for w in _AUTHORITY_WORDS):
        return "authority"
    if any(t.startswith(k) for t in _tokens(text) for k in BRANDS) and any(w in text for w in _SUPPORT_WORDS):
        return "brand"
    return None


def _keyword(text: str, group: str) -> str | None:
    low = f" {text.lower()} "
    for w in KEYWORDS[group]:
        if re.search(rf"(?<![a-z]){re.escape(w)}", low):
            return w
    return None


_VPA_RE = re.compile(r"UPI to ([\w.\-]+@[\w.\-]+)")


def known_vpas(df: pd.DataFrame) -> set[str]:
    if df.empty or "description" not in df:
        return set()
    return {m.group(1).lower() for d in df["description"].fillna("") for m in [_VPA_RE.search(d)] if m}


def _similar_known(upi_id: str, vpas: set[str]) -> str | None:
    handle, _, bank = upi_id.lower().partition("@")
    for v in vpas:
        vh, _, vb = v.partition("@")
        if v == upi_id.lower():
            return None
        if len(handle) >= 4 and (_edit_distance(handle, vh) == 1 or (handle.translate(_HOMOGLYPHS) == vh and handle != vh)
                                 or (handle == vh and bank != vb)):
            return v
    return None


# ---------------------------------------------------------------- the check

@dataclass
class _Acc:
    reasons: list[Reason] = field(default_factory=list)
    checked: list[str] = field(default_factory=list)

    def add(self, code: str, weight: int, text: dict[str, str]) -> None:
        self.reasons.append(Reason(code=code, weight=weight, text=text))


def check(
    *, amount: float, payee: str, upi_id: str, note: str | None, ctx: PayContext, df: pd.DataFrame,
    balance: float, reported: set[str] | frozenset[str] = frozenset(), now: datetime | None = None,
) -> ShieldResult:
    """`df` is the user's transactions before this payment (columns date, amount, merchant, category, description)."""
    t0 = time.perf_counter()
    now = (now or datetime.now(IST)).astimezone(IST)
    acc = _Acc()
    text = " ".join(x for x in (note, ctx.message, payee) if x)

    acc.checked.append("reported")
    if upi_id.lower() in reported:
        acc.add("reported", 70, _fill("reported", upi=upi_id))

    acc.checked.append("lookalike")
    vpas = known_vpas(df)
    brand = brand_imitated(upi_id, payee)
    similar = _similar_known(upi_id, vpas)
    if brand:
        acc.add("lookalike_brand", 40, _fill("lookalike_brand", brand=brand))
    elif similar:
        acc.add("lookalike_payee", 40, _fill("lookalike_payee", similar=similar))

    acc.checked.append("official_sounding")
    official = None if brand else _official_sounding(payee, upi_id)
    if official:
        acc.add(f"official_{official}", 30, _fill("official_sounding", payee=payee))

    acc.checked.append("message")
    for group, key, w in (("threat", "kw_threat", 35), ("kyc", "kw_kyc", 30), ("receive", "kw_receive", 45), ("job", "kw_job", 30)):
        word = _keyword(text, group)
        if word:
            acc.add(key, w, _fill(key, word=word))

    acc.checked.append("call")
    if ctx.on_call:
        if ctx.caller_known is False:
            acc.add("on_call_unknown", 30, _fill("on_call_unknown"))
        else:
            acc.add("on_call", 10, _fill("on_call"))

    acc.checked.append("screen_share")
    if ctx.screen_sharing:
        acc.add("screen_share", 45, _fill("screen_share"))

    acc.checked.append("history")
    out = df[(df["amount"] < 0) & ~df["category"].isin(_NON_SPEND)] if not df.empty else df
    spend = (-out["amount"]) if not out.empty else pd.Series(dtype=float)
    median = float(spend.median()) if len(spend) else 0.0
    paid_before = upi_id.lower() in vpas or (
        not out.empty and out["merchant"].fillna("").str.casefold().eq(payee.casefold()).any()
    )
    if not paid_before and not similar:
        acc.add("new_payee", 15 if amount >= 2000 else 5, _fill("new_payee", payee=payee))
    if median > 0 and amount >= 5000 and amount >= 5 * median:
        acc.add("amount_unusual", 15 if amount < 25000 else 25, _fill("amount_unusual", amount=_inr(amount), mult=f"{amount / median:.0f}"))
    if balance > 0 and amount >= 0.5 * balance and amount >= 2000:
        acc.add("drains_balance", 10, _fill("drains_balance", pct=f"{min(amount / balance * 100, 100):.0f}"))
    if now.hour >= 23 or now.hour < 5:
        acc.add("late_night", 5, _fill("late_night", time=now.strftime("%I:%M %p")))

    # A call with someone not in your contacts makes every other sign worse: most scams are a stranger talking the victim through it.
    codes = {r.code for r in acc.reasons}
    score = sum(r.weight for r in acc.reasons)
    if ctx.on_call and ctx.caller_known is not True and codes & {"new_payee", "official_authority", "official_brand", "kw_threat", "kw_kyc", "kw_receive", "lookalike_brand"}:
        score += 15
    score = min(score, 100)

    hard = "reported" in codes or ("screen_share" in codes and "new_payee" in codes)
    decision: Decision = "HOLD" if hard or score >= HOLD_AT else "WARN" if score >= WARN_AT else "ALLOW"
    if decision == "ALLOW" and codes <= {"new_payee", "late_night"}:
        acc.reasons = []  # nothing worth interrupting the user for

    kind = _classify(codes, ctx, decision)
    title, advice = SCAM_TYPES[kind]
    acc.reasons.sort(key=lambda r: -r.weight)
    return ShieldResult(
        decision=decision, score=score, scam_type=ScamType(key=kind, title=title, advice=advice), reasons=acc.reasons,
        latency_ms=round((time.perf_counter() - t0) * 1000, 2), checked=acc.checked,
    )


def _classify(codes: set[str], ctx: PayContext, decision: Decision) -> str:
    if decision == "ALLOW":
        return "safe"
    if "reported" in codes:
        return "reported"
    if codes & {"kw_threat", "official_authority"}:
        return "digital_arrest"
    if "screen_share" in codes:
        return "remote_access"
    if "kw_kyc" in codes:
        return "kyc"
    if "kw_receive" in codes:
        return "refund"
    if "kw_job" in codes:
        return "job"
    if codes & {"lookalike_brand", "lookalike_payee"}:
        return "lookalike"
    if "official_brand" in codes:
        return "kyc"
    if ctx.on_call:
        return "call_pressure"
    return "unusual"
