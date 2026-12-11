"use client";

import { useEffect, useRef, useState } from "react";
import { FlaskConical, Flag, MessageSquareWarning, MonitorUp, Phone, PhoneOff, ShieldAlert, ShieldCheck, TriangleAlert, Volume2, X } from "lucide-react";
import type { PayContext, ShieldLang, ShieldResult } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Scam Shield screens for the demo pay app. Every sentence about the risk comes from the backend's rules
 * (app/scam_shield.py), written in advance in English, Hindi and Marathi; only the button labels live here. */

const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const LANG_KEY = "finpilot:shield_lang";

const UI: Record<ShieldLang, Record<string, string>> = {
  en: {
    hold: "Payment stopped", warn: "Check before you pay", risk: "Risk", why: "Why", what: "What to do",
    cancel: "Cancel payment", cont: "I know this person, continue", payAnyway: "Pay anyway",
    confirm: "No one on a call or message told me to make this payment.", wait: "You can decide in {s}s",
    listen: "Listen", hangup: "End call", report: "Report this UPI ID", reported: "Reported. Thank you for protecting others.",
    checked: "{n} checks in {ms} ms, before your PIN", paying: "Paying", more: "Show all reasons", fewer: "Show fewer",
    msg: "The message that came with this payment",
    safeTitle: "Payment cancelled", safeBody: "{amount} is still in your account.", help: "Already lost money to a scam? Call 1930 or report at cybercrime.gov.in.",
    home: "Back to home",
  },
  hi: {
    hold: "भुगतान रोका गया", warn: "भुगतान से पहले जाँच लें", risk: "जोखिम", why: "क्यों", what: "क्या करें",
    cancel: "भुगतान रद्द करें", cont: "मैं इस व्यक्ति को जानता/जानती हूँ, आगे बढ़ें", payAnyway: "फिर भी भुगतान करें",
    confirm: "किसी कॉल या संदेश ने मुझे यह भुगतान करने को नहीं कहा।", wait: "{s} सेकंड में आप फ़ैसला कर सकते हैं",
    listen: "सुनें", hangup: "कॉल काटें", report: "इस UPI ID की रिपोर्ट करें", reported: "रिपोर्ट हो गई। दूसरों को बचाने के लिए धन्यवाद।",
    checked: "PIN से पहले {ms} ms में {n} जाँच", paying: "भुगतान", more: "सभी कारण देखें", fewer: "कम देखें",
    msg: "इस भुगतान के साथ आया संदेश",
    safeTitle: "भुगतान रद्द हुआ", safeBody: "{amount} अभी भी आपके खाते में है।", help: "ठगी में पैसे गँवा दिए? 1930 पर कॉल करें या cybercrime.gov.in पर रिपोर्ट करें।",
    home: "होम पर जाएँ",
  },
  mr: {
    hold: "पेमेंट थांबवले", warn: "पैसे पाठवण्याआधी तपासा", risk: "धोका", why: "का", what: "काय करावे",
    cancel: "पेमेंट रद्द करा", cont: "मी या व्यक्तीला ओळखतो/ओळखते, पुढे चला", payAnyway: "तरीही पैसे पाठवा",
    confirm: "कोणत्याही कॉल किंवा संदेशाने मला हे पेमेंट करायला सांगितले नाही.", wait: "{s} सेकंदांत तुम्ही निर्णय घेऊ शकता",
    listen: "ऐका", hangup: "कॉल बंद करा", report: "या UPI ID ची तक्रार करा", reported: "तक्रार नोंदवली. इतरांचे रक्षण केल्याबद्दल धन्यवाद.",
    checked: "PIN आधी {ms} ms मध्ये {n} तपासण्या", paying: "पेमेंट", more: "सर्व कारणे पाहा", fewer: "कमी पाहा",
    msg: "या पेमेंटसोबत आलेला संदेश",
    safeTitle: "पेमेंट रद्द झाले", safeBody: "{amount} अजूनही तुमच्या खात्यात आहेत.", help: "फसवणुकीत पैसे गमावले? 1930 वर कॉल करा किंवा cybercrime.gov.in वर तक्रार करा.",
    home: "होमवर जा",
  },
};
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

export function useShieldLang(): [ShieldLang, (l: ShieldLang) => void] {
  const [lang, setLang] = useState<ShieldLang>("en");
  useEffect(() => {
    const saved = window.localStorage.getItem(LANG_KEY);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    if (saved === "hi" || saved === "mr" || saved === "en") setLang(saved);
  }, []);
  return [lang, (l) => { setLang(l); window.localStorage.setItem(LANG_KEY, l); }];
}

/** Reads the warning aloud with the phone's own voice (works offline). Marathi falls back to a Hindi voice, which reads Devanagari. */
export function speak(text: string, lang: ShieldLang) {
  if (typeof window === "undefined" || !window.speechSynthesis) return;
  const synth = window.speechSynthesis;
  synth.cancel();
  const u = new SpeechSynthesisUtterance(text);
  const want = { en: "en-IN", hi: "hi-IN", mr: "mr-IN" }[lang];
  const voices = synth.getVoices();
  const voice = voices.find((v) => v.lang === want) ?? (lang === "mr" ? voices.find((v) => v.lang === "hi-IN") : undefined) ?? voices.find((v) => v.lang.startsWith(lang));
  u.lang = voice?.lang ?? want;
  if (voice) u.voice = voice;
  u.rate = 0.95;
  synth.speak(u);
}

function LangTabs({ lang, setLang, dark }: { lang: ShieldLang; setLang: (l: ShieldLang) => void; dark?: boolean }) {
  return (
    <div className={cn("flex rounded-full p-1 text-xs font-medium", dark ? "bg-black/20" : "bg-[#f1f3f4]")} role="tablist" aria-label="Language">
      {([["en", "English"], ["hi", "हिंदी"], ["mr", "मराठी"]] as const).map(([k, label]) => (
        <button key={k} role="tab" aria-selected={lang === k} onClick={() => setLang(k)}
          className={cn("rounded-full px-3 py-1.5", lang === k ? (dark ? "bg-white text-[#202124]" : "bg-white text-[#202124] shadow") : dark ? "text-white/85" : "text-[#5f6368]")}>
          {label}
        </button>
      ))}
    </div>
  );
}

export function ShieldScreen({
  result, amount, payee, upiId, message, onCall, onHangUp, onCancel, onContinue, onReport,
}: {
  result: ShieldResult; amount: number; payee: string; upiId: string; message?: string | null; onCall: boolean;
  onHangUp: () => void; onCancel: () => void; onContinue: () => void; onReport: () => Promise<void>;
}) {
  const [lang, setLang] = useShieldLang();
  const t = UI[lang];
  const hold = result.decision === "HOLD";
  const [left, setLeft] = useState(hold ? 10 : 0);
  const [sure, setSure] = useState(false);
  const [all, setAll] = useState(false);
  const [reported, setReported] = useState(false);
  const spoken = useRef<ShieldLang | null>(null);

  useEffect(() => {
    if (left <= 0) return;
    const id = setTimeout(() => setLeft((s) => s - 1), 1000);
    return () => clearTimeout(id);
  }, [left]);

  const script = [result.scam_type.title[lang], result.reasons[0]?.text[lang], result.scam_type.advice[lang]].filter(Boolean).join(". ");
  useEffect(() => { // read it out once per language, as soon as the warning appears
    if (spoken.current === lang) return;
    spoken.current = lang;
    speak(script, lang);
  }, [lang, script]);
  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  const reasons = all ? result.reasons : result.reasons.slice(0, 3);
  const tone = hold ? "bg-[#c5221f]" : "bg-[#e37400]";
  const canPay = hold ? left <= 0 && sure : true;

  return (
    <div className="flex min-h-dvh flex-col bg-white text-[#202124]">
      <div className={cn("px-5 pb-6 pt-4 text-white", tone)}>
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-white/90"><ShieldAlert className="size-4" /> FinPilot Scam Shield</span>
          <LangTabs lang={lang} setLang={setLang} dark />
        </div>
        <div className="mt-5 flex items-start gap-3">
          {hold ? <ShieldAlert className="size-11 shrink-0" /> : <TriangleAlert className="size-11 shrink-0" />}
          <div className="min-w-0">
            <p className="text-sm font-medium text-white/90">{hold ? t.hold : t.warn}</p>
            <h1 className="mt-0.5 text-2xl font-semibold leading-tight">{result.scam_type.title[lang]}</h1>
          </div>
        </div>
        <div className="mt-4 flex items-center gap-3 text-sm">
          <span className="text-white/90">{t.risk}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/25"><div className="h-full rounded-full bg-white" style={{ width: `${result.score}%` }} /></div>
          <span className="font-semibold tabular-nums">{result.score}/100</span>
        </div>
        <p className="mt-3 text-sm text-white/90">{t.paying} <b>{inr(amount)}</b> → {payee} <span className="text-white/75">({upiId})</span></p>
      </div>

      <div className="flex-1 space-y-4 px-5 py-5">
        {onCall && (
          <button onClick={onHangUp} className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#c5221f] py-3 text-base font-semibold text-white active:opacity-80">
            <PhoneOff className="size-5" /> {t.hangup}
          </button>
        )}
        <section>
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#5f6368]">{t.why}</h2>
            <button onClick={() => speak(script, lang)} className="flex items-center gap-1.5 rounded-full border border-[#dadce0] px-3 py-1 text-xs font-medium text-[#1a73e8]"><Volume2 className="size-4" /> {t.listen}</button>
          </div>
          <ul className="mt-2 space-y-2">
            {reasons.map((r) => (
              <li key={r.code} className="flex gap-2.5 rounded-xl bg-[#fce8e6] p-3 text-[15px] leading-snug">
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", r.weight >= 30 ? "bg-[#c5221f]" : "bg-[#e37400]")} />
                <span>{r.text[lang]}</span>
              </li>
            ))}
          </ul>
          {result.reasons.length > 3 && (
            <button onClick={() => setAll((a) => !a)} className="mt-2 text-sm text-[#1a73e8]">{all ? t.fewer : `${t.more} (${result.reasons.length})`}</button>
          )}
        </section>
        {message && (
          <section className="rounded-xl border border-[#dadce0] p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-[#5f6368]"><MessageSquareWarning className="size-4" /> {t.msg}</p>
            <p className="mt-1 text-sm italic text-[#3c4043]">&ldquo;{message}&rdquo;</p>
          </section>
        )}
        {result.scam_type.advice[lang] && (
          <section className="rounded-xl bg-[#e6f4ea] p-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#137333]">{t.what}</h2>
            <p className="mt-1 text-[15px] font-medium leading-snug text-[#0d652d]">{result.scam_type.advice[lang]}</p>
          </section>
        )}
        <button disabled={reported} onClick={async () => { await onReport(); setReported(true); }} className="flex items-center gap-1.5 text-sm font-medium text-[#c5221f] disabled:text-[#137333]">
          <Flag className="size-4" /> {reported ? t.reported : t.report}
        </button>
        <p className="text-[11px] text-[#80868b]">{fill(t.checked, { n: result.checked.length, ms: result.latency_ms })}</p>
      </div>

      <div className="space-y-3 border-t border-[#e8eaed] px-5 pb-8 pt-4">
        <button onClick={onCancel} className="w-full rounded-full bg-[#1a73e8] py-3.5 text-base font-semibold text-white active:opacity-80">{t.cancel}</button>
        {hold && (
          <label className="flex items-start gap-2 text-xs text-[#5f6368]">
            <input type="checkbox" checked={sure} disabled={left > 0} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4" />
            <span>{left > 0 ? fill(t.wait, { s: left }) : t.confirm}</span>
          </label>
        )}
        <button disabled={!canPay} onClick={onContinue} className="w-full py-2 text-sm font-medium text-[#5f6368] underline-offset-2 hover:underline disabled:opacity-40">
          {hold ? t.payAnyway : t.cont}
        </button>
      </div>
    </div>
  );
}

export function SafeScreen({ amount, onHome }: { amount: number; onHome: () => void }) {
  const [lang, setLang] = useShieldLang();
  const t = UI[lang];
  return (
    <div className="flex min-h-dvh flex-col items-center bg-white px-6 pt-10 text-center text-[#202124]">
      <LangTabs lang={lang} setLang={setLang} />
      <div className="mt-12 flex size-20 items-center justify-center rounded-full bg-[#137333]"><ShieldCheck className="size-11 text-white" /></div>
      <p className="mt-6 text-2xl font-semibold">{t.safeTitle}</p>
      <p className="mt-2 text-lg text-[#137333]">{fill(t.safeBody, { amount: inr(amount) })}</p>
      <p className="mt-8 rounded-xl bg-[#f1f3f4] p-4 text-sm text-[#3c4043]">{t.help}</p>
      <button onClick={onHome} className="mt-auto mb-8 w-full rounded-full bg-[#1a73e8] py-3.5 text-base font-medium text-white">{t.home}</button>
    </div>
  );
}

/** Android-style "call in progress" bar. In a real wallet the OS reports the call; here the demo panel simulates it. */
export function CallBar({ call, sharing, onEnd }: { call: SimCall | null; sharing: boolean; onEnd: () => void }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    if (!call) return;
    const id = setInterval(() => setSecs((s) => s + 1), 1000);
    return () => { clearInterval(id); setSecs(0); };
  }, [call]);
  if (!call && !sharing) return null;
  return (
    <div className="sticky top-0 z-30 flex flex-col">
      {call && (
        <div className="flex items-center gap-2 bg-[#188038] px-4 py-1.5 text-xs text-white">
          <Phone className="size-3.5" /> <span className="font-medium">{call.known ? call.label : `Unknown · ${call.label}`}</span>
          <span className="tabular-nums text-white/85">{String(Math.floor((secs + call.startAt) / 60)).padStart(2, "0")}:{String((secs + call.startAt) % 60).padStart(2, "0")}</span>
          <button onClick={onEnd} aria-label="End call" className="ml-auto rounded-full bg-[#c5221f] p-1"><PhoneOff className="size-3.5" /></button>
        </div>
      )}
      {sharing && <div className="flex items-center gap-2 bg-[#c5221f] px-4 py-1 text-xs text-white"><MonitorUp className="size-3.5" /> Screen is being shared</div>}
    </div>
  );
}

export interface SimCall { label: string; known: boolean; startAt: number }

export interface Scenario {
  key: string; title: string; blurb: string; safe?: boolean;
  target: { name: string; upiId: string }; amount: number; note?: string;
  call?: SimCall; sharing?: boolean; source?: PayContext["source"]; message?: string;
}

export const SCENARIOS: Scenario[] = [
  {
    key: "kyc", title: "Fake bank KYC call", blurb: "Caller says your SBI account is blocked until you pay a KYC fee",
    target: { name: "SBI KYC Helpdesk", upiId: "sbi-kyc-update@ybl" }, amount: 9999, note: "KYC verification fee",
    call: { label: "+91 98213 40571", known: false, startAt: 312 },
    message: "Dear customer, your SBI account will be blocked today. Complete KYC by paying the verification fee to sbi-kyc-update@ybl.",
  },
  {
    key: "arrest", title: "'Digital arrest' call", blurb: "Fake police on a video call demand a 'security deposit'",
    target: { name: "Mumbai Cyber Crime Police", upiId: "cbi.mumbai.case@axl" }, amount: 50000, note: "Security deposit, case 2291",
    call: { label: "+91 70451 88230", known: false, startAt: 2710 },
    message: "Your Aadhaar is linked to a money laundering case. An arrest warrant is issued. Pay the security deposit to avoid arrest.",
  },
  {
    key: "refund", title: "Refund QR code", blurb: "A 'buyer' sends a QR to 'receive' your refund", source: "qr",
    target: { name: "Refund Desk", upiId: "refund.desk2291@ybl" }, amount: 4999, note: "Scan to receive your refund of 4999",
  },
  {
    key: "lookalike", title: "Look-alike shop ID", blurb: "amaz0n-pay@ybl: a zero where the o should be",
    target: { name: "Amazon Pay", upiId: "amaz0n-pay@ybl" }, amount: 2499, note: "Order payment",
  },
  {
    key: "screen", title: "Screen-sharing 'helper'", blurb: "Customer care asks you to install AnyDesk and pay ₹1 to verify",
    target: { name: "Customer Care", upiId: "helpdesk.care22@ybl" }, amount: 1, note: "Rs 1 verification",
    call: { label: "+91 81233 90012", known: false, startAt: 95 }, sharing: true,
  },
  {
    key: "reported", title: "Reported scam ID", blurb: "An ID other users already reported", source: "link",
    target: { name: "KBC Lottery", upiId: "kbc.lottery.prize@ybl" }, amount: 1500, note: "Processing fee",
  },
  {
    key: "chai", title: "Everyday chai", blurb: "₹20 at your usual tea stall: goes straight through", safe: true,
    target: { name: "Sharma Tea Stall", upiId: "sharmatea@demo" }, amount: 20,
  },
];

export function DemoPanel({ call, sharing, onCall, onSharing, onScenario, onClose }: {
  call: SimCall | null; sharing: boolean; onCall: (c: SimCall | null) => void; onSharing: (v: boolean) => void;
  onScenario: (s: Scenario) => void; onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-black/40" onClick={onClose}>
      <div className="mx-auto max-h-[85dvh] w-full max-w-md overflow-y-auto rounded-t-3xl bg-white p-5 pb-8 text-[#202124]" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 text-lg font-semibold"><FlaskConical className="size-5 text-[#1a73e8]" /> Scam Shield demo</h2>
          <button aria-label="Close" onClick={onClose} className="rounded-full p-1.5 active:bg-black/10"><X className="size-5" /></button>
        </div>
        <p className="mt-1 text-xs text-[#5f6368]">A real wallet reads calls and screen sharing from the phone. Here you switch them on yourself.</p>
        <div className="mt-4 grid grid-cols-3 gap-2 text-xs font-medium">
          <button onClick={() => onCall(call && !call.known ? null : { label: "+91 98213 40571", known: false, startAt: 180 })}
            className={cn("rounded-xl border p-2.5", call && !call.known ? "border-[#188038] bg-[#e6f4ea] text-[#137333]" : "border-[#dadce0]")}>📞 Unknown caller</button>
          <button onClick={() => onCall(call?.known ? null : { label: "Maa", known: true, startAt: 40 })}
            className={cn("rounded-xl border p-2.5", call?.known ? "border-[#188038] bg-[#e6f4ea] text-[#137333]" : "border-[#dadce0]")}>📞 Saved contact</button>
          <button onClick={() => onSharing(!sharing)}
            className={cn("rounded-xl border p-2.5", sharing ? "border-[#c5221f] bg-[#fce8e6] text-[#c5221f]" : "border-[#dadce0]")}>🖥️ Screen sharing</button>
        </div>
        <h3 className="mt-5 text-xs font-semibold uppercase tracking-wider text-[#5f6368]">Try a scam</h3>
        <ul className="mt-2 space-y-2">
          {SCENARIOS.map((s) => (
            <li key={s.key}>
              <button onClick={() => onScenario(s)} className={cn("w-full rounded-xl border p-3 text-left active:bg-[#f1f3f4]", s.safe ? "border-[#ceead6]" : "border-[#dadce0]")}>
                <span className="flex items-center justify-between text-sm font-medium">{s.title}<span className="text-[#5f6368]">{inr(s.amount)}</span></span>
                <span className="mt-0.5 block text-xs text-[#5f6368]">{s.blurb}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
