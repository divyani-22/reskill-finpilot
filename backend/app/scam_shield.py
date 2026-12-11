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
                "receive", "receive money", "receive payment", "to receive", "credited", "claim", "paisa milega", "inaam", "inam",
                "lucky draw"),
    # KYC scams pair a topic (your KYC, PAN, SIM, power connection) with a threat (blocked, cut off); either alone is everyday
    "kyc": ("verify your account", "sim block", "band ho jayega", "khata band", "account band"),
    "kyc_topic": ("kyc", "ekyc", "pan", "pan card", "aadhaar", "aadhar", "sim", "electricity", "bijli", "connection", "account",
                  "netbanking", "card", "yono", "reward points"),
    "kyc_threat": ("blocked", "block", "suspend", "suspended", "suspension", "freeze", "frozen", "deactivate", "deactivated",
                   "disconnect", "disconnected", "disconnection", "will be cut", "cut today", "expired", "expiring", "pending", "locked", "band"),
    "threat": ("arrest", "arrested", "warrant", "digital arrest", "money laundering", "narcotics", "drugs", "seized", "illegal activity",
               "crime branch", "cyber cell", "cbi", "enforcement directorate", "your video", "private video", "all your contacts",
               "make it viral", "leak your"),
    # police, court, customs, a parcel: only a threat when money or a case is demanded with them
    "threat_weak": ("police", "court", "customs", "trai", "fedex", "parcel", "summons"),
    "threat_demand": ("pay", "penalty", "deposit", "fine", "case", "disconnected", "verification account", "transfer"),
    "family": ("new number", "my new number", "naya number", "phone broken", "phone is broken", "phone got broken",
               "lost my phone", "phone kho gaya", "this is my new", "save this number"),
    "job": ("task", "prepaid task", "part time", "part-time", "work from home", "earn", "daily income", "like videos",
            "liking videos", "youtube likes", "rating", "per rating", "per like", "data entry job"),
    "invest": ("guaranteed return", "guaranteed returns", "double your money", "double your", "trading tips", "investment plan",
               "returns in", "% returns", "% return", "crypto", "mining plan", "ipo allotment", "vip stock", "stock group",
               "high returns", "daily profit", "withdraw 1000 every day", "every day withdraw"),
    "fee": ("registration fee", "processing fee", "pay first", "fee first", "charge first", "first pay", "gate pass", "release the amount",
            "to release", "insurance charge", "advance fee", "delivery charge", "joining fee", "membership"),
}
# a message asking you to act (in a payment the act is the payment itself)
_ACTION = ("pay", "scan", "enter", "share", "reply", "click", "claim", "accept", "verify", "send", "transfer", "deposit", "tap", "open", "upi pin",
           "qr", "collect request", "fee")
_SMALL_PAY_RE = re.compile(r"(?<![a-z])(send|pay|transfer)\s+(rs\.?|₹|inr)?\s?1(?!\d)")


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
    "kw_family": {
        "en": "The message claims to be someone you know on a new number (\"{word}\"). Call them on the number you already have before you pay.",
        "hi": "संदेश किसी जान-पहचान वाले का नया नंबर होने का दावा करता है (\"{word}\")। भुगतान से पहले उन्हें उनके पुराने नंबर पर कॉल करें।",
        "mr": "संदेश ओळखीच्या व्यक्तीचा नवीन नंबर असल्याचा दावा करतो (\"{word}\"). पैसे पाठवण्याआधी त्यांना त्यांच्या जुन्या नंबरवर फोन करा.",
    },
    "kw_invest": {
        "en": "The message promises big or fixed returns (\"{word}\"). Guaranteed high returns are the mark of an investment scam.",
        "hi": "संदेश बड़े या पक्के मुनाफ़े का वादा करता है (\"{word}\")। पक्का ऊँचा मुनाफ़ा निवेश ठगी की पहचान है।",
        "mr": "संदेश मोठ्या किंवा खात्रीशीर परताव्याचे आश्वासन देतो (\"{word}\"). खात्रीशीर मोठा परतावा ही गुंतवणूक फसवणुकीची खूण आहे.",
    },
    "kw_fee": {
        "en": "The message asks you to pay first (\"{word}\"). Real loans, jobs, prizes and buyers never ask for money up front.",
        "hi": "संदेश पहले पैसे भरने को कहता है (\"{word}\")। असली लोन, नौकरी, इनाम या ख़रीदार कभी पहले पैसे नहीं माँगते।",
        "mr": "संदेश आधी पैसे भरायला सांगतो (\"{word}\"). खरे कर्ज, नोकरी, बक्षीस किंवा खरेदीदार कधीही आधी पैसे मागत नाहीत.",
    },
    "kw_urgent": {
        "en": "The message pushes you to act fast (\"{word}\"). Scammers rush people so they do not stop to check.",
        "hi": "संदेश आपको जल्दी करने को कहता है (\"{word}\")। ठग जल्दबाज़ी कराते हैं ताकि लोग रुककर जाँच न करें।",
        "mr": "संदेश तुम्हाला घाई करायला सांगतो (\"{word}\"). लोकांनी थांबून तपासू नये म्हणून फसवणूक करणारे घाई करवतात.",
    },
    "asks_secret": {
        "en": "The message asks for your {word}. No bank, company or officer ever needs your UPI PIN, OTP or CVV.",
        "hi": "संदेश आपका {word} माँग रहा है। कोई बैंक, कंपनी या अधिकारी कभी आपका UPI PIN, OTP या CVV नहीं माँगता।",
        "mr": "संदेश तुमचा {word} मागत आहे. कोणतीही बँक, कंपनी किंवा अधिकारी कधीही तुमचा UPI PIN, OTP किंवा CVV मागत नाही.",
    },
    "apk": {
        "en": "The message asks you to install an app file ({link}). Apps like this can read your OTPs and control your phone.",
        "hi": "संदेश आपसे एक ऐप फ़ाइल इंस्टॉल करने को कहता है ({link})। ऐसे ऐप आपके OTP पढ़ सकते हैं और आपका फ़ोन चला सकते हैं।",
        "mr": "संदेश तुम्हाला एक ॲप फाइल इन्स्टॉल करायला सांगतो ({link}). अशी ॲप्स तुमचे OTP वाचू शकतात आणि तुमचा फोन चालवू शकतात.",
    },
    "link_brand": {
        "en": "The link {link} pretends to be {brand}, but it is not {brand}'s real website.",
        "hi": "लिंक {link} {brand} होने का दिखावा करता है, लेकिन यह {brand} की असली वेबसाइट नहीं है।",
        "mr": "{link} ही लिंक {brand} असल्याचे भासवते, पण ही {brand} ची खरी वेबसाइट नाही.",
    },
    "link_short": {
        "en": "{link} is a short link that hides where it really goes.",
        "hi": "{link} एक छोटा लिंक है जो छिपाता है कि वह असल में कहाँ ले जाता है।",
        "mr": "{link} ही एक छोटी लिंक आहे, ती खरी कुठे नेते हे लपवते.",
    },
    "link": {
        "en": "The message has a link ({link}). Do not pay or log in through links that come in messages.",
        "hi": "संदेश में एक लिंक है ({link})। संदेश में आए लिंक से भुगतान या लॉग-इन न करें।",
        "mr": "संदेशात एक लिंक आहे ({link}). संदेशात आलेल्या लिंकवरून पेमेंट किंवा लॉग-इन करू नका.",
    },
    "elder_limit": {
        "en": "Payments of {amount} or more need {name}'s approval. You turned this on.",
        "hi": "{amount} या उससे ज़्यादा के भुगतान के लिए {name} की मंज़ूरी चाहिए। यह आपने चालू किया था।",
        "mr": "{amount} किंवा त्याहून जास्त पेमेंटसाठी {name} यांची मंजुरी लागते. हे तुम्ही सुरू केले होते.",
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
    "investment": (
        {"en": "Looks like an investment scam", "hi": "यह निवेश वाली ठगी लगती है", "mr": "ही गुंतवणुकीची फसवणूक वाटते"},
        {"en": "Invest only through a SEBI-registered broker's own app. Check the name on sebi.gov.in.",
         "hi": "सिर्फ़ SEBI-पंजीकृत ब्रोकर के अपने ऐप से निवेश करें। नाम sebi.gov.in पर जाँचें।",
         "mr": "फक्त SEBI-नोंदणीकृत ब्रोकरच्या स्वतःच्या ॲपमधूनच गुंतवणूक करा. नाव sebi.gov.in वर तपासा."},
    ),
    "advance_fee": (
        {"en": "Looks like an advance-fee scam", "hi": "यह 'पहले फ़ीस भरो' वाली ठगी लगती है", "mr": "ही 'आधी फी भरा' प्रकारची फसवणूक वाटते"},
        {"en": "Do not pay anything up front. A real lender, employer or buyer takes no fee before giving you money.",
         "hi": "पहले कुछ भी भुगतान न करें। असली लोन देने वाला, नौकरी देने वाला या ख़रीदार पैसे देने से पहले फ़ीस नहीं लेता।",
         "mr": "आधी काहीही पैसे भरू नका. खरा कर्ज देणारा, नोकरी देणारा किंवा खरेदीदार पैसे देण्याआधी फी घेत नाही."},
    ),
    "impersonation": (
        {"en": "Someone may be pretending to be family or a friend", "hi": "कोई परिवार या दोस्त होने का नाटक कर रहा हो सकता है", "mr": "कोणीतरी कुटुंबातील किंवा मित्र असल्याचे भासवत असू शकते"},
        {"en": "Call the person on the number you already have. Do not pay until you hear their voice.",
         "hi": "उस व्यक्ति को उनके पुराने नंबर पर कॉल करें। उनकी आवाज़ सुने बिना भुगतान न करें।",
         "mr": "त्या व्यक्तीला तुमच्याकडे असलेल्या नंबरवर फोन करा. त्यांचा आवाज ऐकल्याशिवाय पैसे पाठवू नका."},
    ),
    "phishing": (
        {"en": "Looks like a phishing message", "hi": "यह फ़िशिंग (धोखे वाला) संदेश लगता है", "mr": "हा फिशिंग (फसवा) संदेश वाटतो"},
        {"en": "Do not tap the link or share any code. Open the official app yourself, and report the message at 1930 or on Chakshu (sancharsaathi.gov.in).",
         "hi": "लिंक न खोलें और कोई कोड न बताएँ। असली ऐप खुद खोलें, और संदेश की रिपोर्ट 1930 पर या चक्षु (sancharsaathi.gov.in) पर करें।",
         "mr": "लिंक उघडू नका आणि कोणताही कोड सांगू नका. अधिकृत ॲप स्वतः उघडा, आणि संदेशाची तक्रार 1930 वर किंवा चक्षु (sancharsaathi.gov.in) वर करा."},
    ),
    "elder_limit": (
        {"en": "Big payment: family approval needed", "hi": "बड़ा भुगतान: परिवार की मंज़ूरी चाहिए", "mr": "मोठे पेमेंट: कुटुंबाची मंजुरी हवी"},
        {"en": "You asked FinPilot to check large payments with your trusted person first.",
         "hi": "आपने FinPilot से कहा था कि बड़े भुगतान पहले आपके भरोसेमंद व्यक्ति से पूछे।",
         "mr": "तुम्ही FinPilot ला सांगितले होते की मोठी पेमेंट्स आधी तुमच्या विश्वासू व्यक्तीला विचारावी."},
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
    plain = handle.translate(_HOMOGLYPHS).replace("rn", "m").replace("vv", "w")  # paytrn -> paytm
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


def _has(low: str, w: str) -> bool:
    return re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", low) is not None


def _keyword(text: str, group: str) -> str | None:
    low = f" {text.lower()} "
    return next((w for w in KEYWORDS[group] if _has(low, w)), None)


def _keyword_count(text: str, group: str) -> int:
    low = f" {text.lower()} "
    return sum(1 for w in KEYWORDS[group] if _has(low, w))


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


# ---------------------------------------------------------------- messages, links and QR codes

_URGENT = ("today", "immediately", "urgent", "within 24 hours", "within 2 hours", "last date", "last chance", "expires",
           "expiring", "right now", "tonight", "turant", "jaldi", "abhi", "aaj hi", "aaj raat")
_SECRETS = (("upi pin", "UPI PIN"), ("mpin", "UPI PIN"), ("pin", "PIN"), ("otp", "OTP"), ("cvv", "CVV"),
            ("password", "password"), ("one time password", "OTP"))
_SHORTENERS = {"bit.ly", "tinyurl.com", "cutt.ly", "rb.gy", "is.gd", "shorturl.at", "goo.gl", "t.ly", "tiny.cc", "t.co", "ow.ly", "s.id"}
OFFICIAL_DOMAINS = {
    "amazon.in", "amazon.com", "flipkart.com", "paytm.com", "phonepe.com", "sbi.co.in", "onlinesbi.sbi", "sbi.bank.in",
    "hdfcbank.com", "icicibank.com", "axisbank.com", "kotak.com", "irctc.co.in", "swiggy.com", "zomato.com", "airtel.in",
    "jio.com", "licindia.in", "epfindia.gov.in", "incometax.gov.in", "uidai.gov.in", "npci.org.in", "rbi.org.in",
    "myntra.com", "meesho.com", "bescom.co.in", "mahadiscom.in", "pay.google.com", "google.com",
}
_URL_RE = re.compile(r"(?i)\b((?:https?://|www\.)[^\s<>\"']+|[a-z0-9][a-z0-9\-]*(?:\.[a-z0-9\-]+)*\.(?:com|in|net|org|xyz|top|info|link|live|online|site|cc|me|ly|gd|at|co|sbi|bank)(?:/[^\s<>\"']*)?)")
_VPA_TEXT_RE = re.compile(r"(?<![\w.\-])([a-zA-Z0-9][\w.\-]{1,}@[a-zA-Z][a-zA-Z0-9]{1,})(?![\w.@])")
_AMOUNT_RE = re.compile(r"(?i)(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d{1,2})?)")


def _registrable(host: str) -> str:
    parts = host.lower().split(".")
    if len(parts) >= 3 and parts[-2] in {"co", "gov", "org", "net", "ac", "bank"} and parts[-1] == "in":
        return ".".join(parts[-3:])
    return ".".join(parts[-2:])


def _host(link: str) -> str:
    l = re.sub(r"^(?i:https?://)", "", link)
    return l.split("/")[0].split("?")[0].split(":")[0].lower().rstrip(".")


def link_brand(link: str) -> str | None:
    """The brand a link pretends to be: sbi-kyc-update.xyz, amaz0n-refund.in, hdfcbank.verify-now.com."""
    host = _host(link)
    reg = _registrable(host)
    if reg in OFFICIAL_DOMAINS or host in OFFICIAL_DOMAINS or reg.endswith(".gov.in"):
        return None
    plain = host.translate(_HOMOGLYPHS)
    toks = _tokens(plain)
    letters = re.sub(r"[^a-z]", "", plain)
    for key, name in BRANDS.items():
        if (any(t.startswith(key) for t in toks) if key in _SHORT_BRANDS else key in letters):
            return name
    for tok in toks:
        for key, name in BRANDS.items():
            if key in _SHORT_BRANDS or len(tok) < 5 or tok == key:
                continue
            if _edit_distance(tok, key) == 1 or sorted(tok) == sorted(key):  # one typo, or swapped letters (flipkrat)
                return name
    return None


def _text_signals(acc: "_Acc", text: str, payment: bool = True) -> None:
    """Signals any text can carry: scam scripts, urgency, a request for a PIN or OTP, and links. In a payment the user is
    already paying, so bait like "refund" counts as it is; in a bare message it counts only when the message asks them to act."""
    acc.checked.append("message")
    low = f" {text.lower()} "
    unofficial = [l for l in links_in(text) if _registrable(_host(l)) not in OFFICIAL_DOMAINS and not _registrable(_host(l)).endswith(".gov.in")]
    acts = payment or any(_has(low, w) for w in _ACTION) or bool(unofficial) or bool(_VPA_TEXT_RE.search(text))
    words: dict[str, str | None] = {
        "threat": _keyword(text, "threat") or (_keyword(text, "threat_weak") if _keyword(text, "threat_demand") else None),
        "kyc": _keyword(text, "kyc") or (_keyword(text, "kyc_threat") if _keyword(text, "kyc_topic") else None),
        "receive": _keyword(text, "receive") if acts else None,
        "job": _keyword(text, "job"),
        "family": _keyword(text, "family"),
        "invest": _keyword(text, "invest"),
        "fee": _keyword(text, "fee") or ("Rs 1" if _SMALL_PAY_RE.search(low) else None),
    }
    for group, key, w in (("threat", "kw_threat", 35), ("kyc", "kw_kyc", 30), ("receive", "kw_receive", 45), ("job", "kw_job", 30),
                          ("family", "kw_family", 35), ("invest", "kw_invest", 35), ("fee", "kw_fee", 35)):
        word = words[group]
        if word:
            extra = min(_keyword_count(text, group) - 1, 2) * 15 if group in KEYWORDS else 0  # a script piling up the same bait
            acc.add(key, w + max(extra, 0), _fill(key, word=word))
    low = f" {text.lower()} "
    word = next((w for w in _URGENT if re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", low)), None)
    if word:
        acc.add("kw_urgent", 15, _fill("kw_urgent", word=word))
    secret = next((label for w, label in _SECRETS if re.search(rf"(?<![a-z]){re.escape(w)}(?![a-z])", low)), None)
    if secret and _asks(low):
        acc.add("asks_secret", 45, _fill("asks_secret", word=secret))
    acc.checked.append("links")
    links = links_in(text)
    apk = next((l for l in links if re.search(r"\.apk\b", l, re.I)), None)
    if apk or re.search(r"\.apk(?![a-z])|(?<![a-z])(anydesk|teamviewer|rustdesk|quicksupport)(?![a-z])", low) or (
            links and re.search(r"(?<![a-z])(install|download)(?![a-z]).{0,20}(?<![a-z])app(?![a-z])", low)):
        acc.add("apk", 45, _fill("apk", link=apk or (_host(links[0]) if links else "AnyDesk")))
    for l in links:
        brand = link_brand(l)
        if brand:
            acc.add("link_brand", 40, _fill("link_brand", link=_host(l), brand=brand))
            break
    else:
        short = next((l for l in links if _registrable(_host(l)) in _SHORTENERS or _host(l) in _SHORTENERS), None)
        if short:
            acc.add("link_short", 25, _fill("link_short", link=_host(short)))
        elif links and not all(_registrable(_host(l)) in OFFICIAL_DOMAINS for l in links):
            acc.add("link", 10, _fill("link", link=_host(links[0])))


_ASK_VERB = re.compile(r"(?<![a-z])(share|send|tell|enter|give|batao|bhejo|provide|type|reply)(?![a-z])")
_NEGATION = re.compile(r"(?<![a-z])(do not|don't|dont|never|not to|mat|na)\s+(\w+\s+)?$")


def _asks(low: str) -> bool:
    """A request to hand something over. "Do not share your OTP" (every genuine bank SMS) is the opposite, so it does not count."""
    return any(not _NEGATION.search(low[max(0, m.start() - 20):m.start()]) for m in _ASK_VERB.finditer(low))


def links_in(text: str) -> list[str]:
    out = []
    for m in _URL_RE.finditer(text):
        l = m.group(1).rstrip(".,;:!?)")
        if "@" in text[max(0, m.start() - 40):m.start()] and not l.lower().startswith(("http", "www")):
            pre = text[:m.start()]
            if re.search(r"@[\w.\-]*$", pre):  # the tail of an email address or UPI ID, not a link
                continue
        if l.lower().startswith("upi://"):
            continue
        out.append(l)
    return out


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

    _text_signals(acc, text)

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

    hard = "reported" in codes or ("screen_share" in codes and "new_payee" in codes) or "apk" in codes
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
    if codes & {"screen_share", "apk"}:
        return "remote_access"
    if "kw_kyc" in codes:
        return "kyc"
    if "kw_receive" in codes:
        return "refund"
    if "kw_job" in codes:
        return "job"
    if "kw_invest" in codes:
        return "investment"
    if "kw_fee" in codes:
        return "advance_fee"
    if "kw_family" in codes:
        return "impersonation"
    if codes & {"asks_secret", "link_brand", "link_short"}:
        return "phishing"
    if codes & {"lookalike_brand", "lookalike_payee"}:
        return "lookalike"
    if "official_brand" in codes:
        return "kyc"
    if ctx.on_call:
        return "call_pressure"
    return "unusual"


# ---------------------------------------------------------------- check a message, link, UPI ID or QR before paying

Verdict = Literal["scam", "suspicious", "clear"]


class PayTarget(BaseModel):
    upi_id: str
    name: str
    amount: float | None = None
    note: str | None = None


class MessageResult(BaseModel):
    verdict: Verdict
    score: int
    scam_type: ScamType
    reasons: list[Reason]
    upi_ids: list[str]
    links: list[str]
    amount: float | None
    target: PayTarget | None  # the one UPI ID the text asks you to pay, if there is exactly one
    latency_ms: float
    checked: list[str]


def parse_upi_uri(text: str) -> PayTarget | None:
    """upi://pay?pa=..&pn=..&am=..&tn=.. (what a UPI QR code holds)."""
    from urllib.parse import parse_qs, urlparse

    m = re.search(r"(?i)upi://pay\?[^\s]+", text)
    if not m:
        return None
    q = {k.lower(): v[0] for k, v in parse_qs(urlparse(m.group(0)).query).items() if v}
    pa = q.get("pa", "").strip()
    if not re.fullmatch(r"[\w.\-]{2,}@[\w.\-]{2,}", pa):
        return None
    try:
        am = float(q["am"]) if q.get("am") else None
    except ValueError:
        am = None
    return PayTarget(upi_id=pa, name=(q.get("pn") or pa.split("@")[0]).strip()[:80], amount=am, note=(q.get("tn") or None))


def _name_from_handle(upi_id: str) -> str:
    return re.sub(r"[._\-]+", " ", upi_id.split("@")[0]).strip().title()[:80] or upi_id


def check_message(text: str, *, reported: set[str] | frozenset[str] = frozenset(), known: set[str] | frozenset[str] = frozenset()) -> MessageResult:
    """Scam signs in an SMS, WhatsApp message, payment link, UPI ID or the contents of a QR code. `known` are UPI IDs the
    user has paid before. The same rules as `check`, without the payment-history ones; nothing here needs a model."""
    t0 = time.perf_counter()
    text = (text or "").strip()[:4000]
    acc = _Acc()
    qr = parse_upi_uri(text)
    scan = text if not qr else f"{text} {qr.name} {qr.note or ''}"
    vpas: list[str] = []
    for v in ([qr.upi_id] if qr else []) + [m.group(1) for m in _VPA_TEXT_RE.finditer(re.sub(r"(?i)upi://pay\?\S+", " ", text))]:
        v = v.rstrip(".")
        if "." in v.split("@")[1] or v.lower() in (x.lower() for x in vpas):
            continue  # name@gmail.com is an email address, not a UPI ID
        vpas.append(v)

    acc.checked.append("reported")
    hit = next((v for v in vpas if v.lower() in reported), None)
    if hit:
        acc.add("reported", 70, _fill("reported", upi=hit))
    acc.checked.append("lookalike")
    for v in vpas:
        brand = brand_imitated(v)
        similar = _similar_known(v, set(known))
        if brand:
            acc.add("lookalike_brand", 40, _fill("lookalike_brand", brand=brand))
            break
        if similar:
            acc.add("lookalike_payee", 40, _fill("lookalike_payee", similar=similar))
            break
    acc.checked.append("official_sounding")
    if not any(r.code == "lookalike_brand" for r in acc.reasons):
        for v in vpas:
            official = _official_sounding(qr.name if qr and v == qr.upi_id else "", v)
            if official:
                acc.add(f"official_{official}", 30, _fill("official_sounding", payee=qr.name if qr and v == qr.upi_id else v))
                break
    _text_signals(acc, scan, payment=False)

    codes = {r.code for r in acc.reasons}
    score = min(sum(r.weight for r in acc.reasons), 100)
    hard = bool(codes & {"reported", "apk"}) or ("asks_secret" in codes and len(codes) > 1)
    verdict: Verdict = "scam" if hard or score >= HOLD_AT else "suspicious" if score >= WARN_AT else "clear"
    decision: Decision = {"scam": "HOLD", "suspicious": "WARN", "clear": "ALLOW"}[verdict]
    kind = _classify(codes, PayContext(), decision)
    if kind == "unusual":
        kind = "phishing" if codes & {"link", "kw_urgent"} else "unusual"
    title, advice = SCAM_TYPES[kind]
    acc.reasons.sort(key=lambda r: -r.weight)

    amount = qr.amount if qr and qr.amount else None
    if amount is None:
        m = _AMOUNT_RE.search(text)
        if m:
            try:
                amount = float(m.group(1).replace(",", ""))
            except ValueError:
                amount = None
    target = qr if qr else (PayTarget(upi_id=vpas[0], name=_name_from_handle(vpas[0]), amount=amount) if len(vpas) == 1 else None)
    return MessageResult(
        verdict=verdict, score=score, scam_type=ScamType(key=kind, title=title, advice=advice), reasons=acc.reasons,
        upi_ids=vpas, links=links_in(text), amount=amount, target=target,
        latency_ms=round((time.perf_counter() - t0) * 1000, 2), checked=acc.checked,
    )
