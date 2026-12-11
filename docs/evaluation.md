# How accurate is Scam Shield?

Scam Shield makes a decision before the UPI PIN screen: **ALLOW**, **WARN** (the user sees the reasons and can still pay) or **HOLD** (the payment stops until the user cancels, or until a trusted family member approves). This page reports how often those decisions are right, how we measured that, and where the numbers are weak.

Run it yourself:

```bash
cd backend
python -m app.eval.scam_eval                 # all sets, printed
python -m app.eval.scam_eval --json out.json # the same, as JSON
python -m app.eval.scam_eval --messages my_labelled_sms.csv   # your own data: columns text,label (label = scam or legit)
```

The bank console (`/console`) runs the same code on the server and shows the results live.

## The short version

| Set | Cases | Scams caught (any warning) | Genuine payments or messages wrongly flagged | Scams stopped outright (HOLD) | Genuine wrongly stopped |
|---|---|---|---|---|---|
| Synthetic UPI payments | 600 (300 scam, 300 genuine) | **90.0%** | 22.0% (warnings only) | **76.0%** | **0%** |
| Same, second random draw | 600 | 90.0% | 21.7% | 76.0% | 0% |
| Messages, **held out** | 70 (35 scam, 35 genuine) | **80.0%** | **5.7%** | 34.3% | 2.9% |
| Messages, tuning set | 112 (60 scam, 52 genuine) | 98.3% | 1.9% | 68.3% | 0% |

Decision time: about 1 ms per payment (p95 1.4 ms) and 0.3 ms per message (p95 0.5 ms) on one CPU core. There is no AI model in the decision path, so it is fast, gives the same answer each time and works offline.

**The held-out messages are the honest number for messages.** The tuning set flatters the rules, because we fixed the rules until they passed it.

## What "caught" and "wrongly flagged" mean

- **Scams caught (recall):** of the real scams, the share that got a warning or a hold.
- **Wrongly flagged (false positive rate):** of the genuine cases, the share that got a warning or a hold.
- **Precision:** of everything flagged, the share that was really a scam.
- We report two thresholds. "Any warning" counts WARN and HOLD. "Stopped" counts HOLD only. A wrong WARN costs the user one extra tap; a wrong HOLD blocks a real payment, so we keep that near zero.

## Payments: synthetic data

No public dataset of labelled UPI scam payments exists. Banks and NPCI do not publish one. So we generated payments from patterns in public advisories (RBI, NPCI, I4C, bank fraud pages) and labelled them by construction. `app/eval/scam_eval.py` builds each case with a payer's 60-day history, so the rules see what a wallet would know: known payees, the usual amount, the balance.

| Scam kind (30 each) | Allowed | Warned | Held |
|---|---|---|---|
| Call from an unknown number, new payee | 0 | 0 | 30 |
| Digital arrest (fake police or CBI) | 0 | 0 | 30 |
| Impersonation of a relative or official | 0 | 0 | 30 |
| Job or task scam | 0 | 7 | 23 |
| KYC or bank-call scam | 0 | 3 | 27 |
| Look-alike UPI ID (paytrn, sbi-kyc) | 0 | 30 | 0 |
| Refund or prize QR | 0 | 2 | 28 |
| Screen-sharing or remote app | 0 | 0 | 30 |
| ID already reported as a scam | 0 | 0 | 30 |
| **"Groomed":** built to slip past the rules (an existing payee, a normal amount, no call, no keywords) | **30** | 0 | 0 |

| Genuine kind | Cases | Allowed | Warned | Held |
|---|---|---|---|---|
| Small payment to a known payee | 60 | 60 | 0 | 0 |
| Rent, friend split, late-night food, new shop's QR, known caller | 30 each | all | 0 | 0 |
| Utility bill | 30 | 24 | 6 | 0 |
| **Big first payment to a new payee** | 30 | 0 | 30 | 0 |
| **Paying a delivery agent while on the phone** | 30 | 0 | 30 | 0 |

What this shows:

- **The 22% false-alarm rate is all WARN, and it comes from two kinds we added on purpose.** A large first payment to a stranger, or a payment made during a call with an unknown number, *looks* exactly like the start of a scam. We warn on both and accept the extra tap. Nothing genuine was held.
- **The 10% of scams we miss are the groomed ones.** A scammer who has already become a known payee and asks for a normal amount, with no call and no message, leaves nothing for a rules engine to see. Catching these needs network data across many users, which is what a bank (or RBI's MuleHunter) has and a single phone does not. The shared scam registry in the console is the first step: once one user reports an ID, every wallet and API caller holds payments to it.
- **The share of each kind is our choice.** Real traffic is mostly small payments to known people, so the real-world false-alarm rate would be far lower than 22%, and the real-world miss rate depends on how common groomed scams are. Neither can be known without a bank's data.
- A second random draw (a different seed) gives the same numbers, so they are not an accident of one sample.

## Messages: team-labelled

The message checker reads an SMS, WhatsApp text, link or QR content and says *scam*, *suspicious* or *clear*. We wrote and labelled the messages ourselves, in English, Hindi, Marathi and Hinglish, based on scams reported in Indian news and police advisories, together with real-looking genuine messages: bank credit alerts, OTPs, delivery notices, tax refunds, bill reminders.

- **Tuning set (112):** we changed the rules until these passed. Fixes it forced: whole-word matching ("earned" no longer matches "earn"), "do not share your OTP" is no longer read as a request for the OTP, a real bank alert with an official link is no longer flagged, and investment, advance-fee and sextortion scams are now caught.
- **Held-out set (70):** written after the tuning, run once and not used to change anything. This is the number to quote.

What the held-out set got wrong (all nine are in the console):

- **Missed (7):** a Hinglish lucky-draw message, two "I'm on a friend's phone" or "your son's professor" impersonations with no link or ID, a WhatsApp code request phrased as "reply with the code", a Netflix phishing link on a domain that doesn't imitate a bank, a "sent to you by mistake, please return it" scam, and a fake Zomato customer-care number.
- **False alarms (2):** a gas-delivery OTP that says "share it only with the delivery person", and an Amazon Pay cashback credit.

Most misses are messages with nothing to point at (no link, no UPI ID, no threat) that ask for money for a believable reason. Those are where a language model would help. We kept it out of the decision path for speed and predictability; the next step would be to use it only on messages the rules call *clear* but that ask for money.

## Limits, stated plainly

1. **Payments are synthetic.** The numbers show the rules do what they were designed to do. They are not a measurement of real-world fraud. A pilot on a bank's labelled transactions is the only way to get one.
2. **Messages were labelled by the team**, not by an independent group, and 70 held-out messages is a small sample: the 80% recall has a wide margin (roughly 64% to 90% at 95% confidence).
3. **The public ScamShield-IN SMS dataset could not be downloaded from our build machine.** The `--messages` option takes it, or any CSV with `text,label` columns, so it can be run locally.
4. We wrote both the rules and the test cases, so there is a risk of testing what we already expect. The groomed scams and the hard genuine kinds are there to push against that.

## Where the code is

- Rules: `backend/app/scam_shield.py`
- Evaluation and synthetic data: `backend/app/eval/scam_eval.py`, messages in `backend/app/eval/messages.py`
- API used by the console: `backend/app/api/shield_api_router.py` (`/api/v1/assess`, `/api/v1/check-message`, `/api/console/*`)
- Bank console: `frontend/app/console/page.tsx`
