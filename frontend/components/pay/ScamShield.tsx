"use client";

import { useEffect, useRef, useState } from "react";
import { Flag, FlaskConical, Hourglass, UserCheck, MessageSquareWarning, MonitorUp, Phone, PhoneOff, ShieldAlert, ShieldCheck, Sparkles, TriangleAlert, Volume2, X } from "lucide-react";
import type { PayContext, ShieldLang, ShieldResult, TrustedPerson } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Scam Shield screens. They sit inside the demo wallet the way a FinPilot SDK would sit inside any UPI app, so they use
 * FinPilot's own design (sage canvas, white cards, Outfit headings, lime actions), not the wallet's. Every sentence about
 * the risk comes from the backend's rules (app/scam_shield.py), written in advance in English, Hindi and Marathi. */

const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const LANG_KEY = "finpilot:shield_lang";

export const UI: Record<ShieldLang, Record<string, string>> = {
  en: {
    brand: "Scam Shield", hold: "Payment stopped", warn: "Check before you pay", risk: "Scam risk", why: "Why FinPilot stopped this",
    whyWarn: "What FinPilot noticed", what: "What to do", cancel: "Cancel payment", cont: "I know this person, continue", payAnyway: "Pay anyway",
    confirm: "No one on a call or message told me to make this payment.", wait: "You can decide in {s}s",
    listen: "Listen", hangup: "End the call", report: "Report this UPI ID", reported: "Reported. Thank you for protecting others.",
    checked: "{n} checks in {ms} ms on this phone, before your PIN. Every reason comes from a fixed rule, not AI.",
    paying: "Paying", to: "to", more: "Show all reasons", fewer: "Show fewer", high: "High", medium: "Medium",
    msg: "The message that came with this payment",
    checking: "Checking this payment", checkingSub: "Before you enter your PIN",
    safeTitle: "Payment cancelled", safeBody: "{amount} is still in your account.", help: "Already lost money to a scam? Call 1930 or report it at cybercrime.gov.in.",
    home: "Back to home", stopped: "Stopped by Scam Shield",
    ask: "Ask {name} to approve", askNote: "{name} ({relation}) must approve this payment first. They get it on their phone.",
    waiting: "Waiting for {name}", waitingSub: "We sent this payment to {name}'s phone. Nothing is paid until they approve.",
    callThem: "While you wait, call {name} yourself on the number you already have.", declined: "{name} declined this payment",
    approved: "{name} approved", approvedSub: "Enter your PIN to pay.", sent: "Request sent",
  },
  hi: {
    brand: "स्कैम शील्ड", hold: "भुगतान रोका गया", warn: "भुगतान से पहले जाँच लें", risk: "ठगी का जोखिम", why: "FinPilot ने इसे क्यों रोका",
    whyWarn: "FinPilot ने क्या देखा", what: "क्या करें", cancel: "भुगतान रद्द करें", cont: "मैं इस व्यक्ति को जानता/जानती हूँ, आगे बढ़ें", payAnyway: "फिर भी भुगतान करें",
    confirm: "किसी कॉल या संदेश ने मुझे यह भुगतान करने को नहीं कहा।", wait: "{s} सेकंड में आप फ़ैसला कर सकते हैं",
    listen: "सुनें", hangup: "कॉल काटें", report: "इस UPI ID की रिपोर्ट करें", reported: "रिपोर्ट हो गई। दूसरों को बचाने के लिए धन्यवाद।",
    checked: "PIN से पहले इसी फ़ोन पर {ms} ms में {n} जाँच। हर कारण एक तय नियम से आता है, AI से नहीं।",
    paying: "भुगतान", to: "को", more: "सभी कारण देखें", fewer: "कम देखें", high: "ज़्यादा", medium: "मध्यम",
    msg: "इस भुगतान के साथ आया संदेश",
    checking: "इस भुगतान की जाँच हो रही है", checkingSub: "आपके PIN डालने से पहले",
    safeTitle: "भुगतान रद्द हुआ", safeBody: "{amount} अभी भी आपके खाते में है।", help: "ठगी में पैसे गँवा दिए? 1930 पर कॉल करें या cybercrime.gov.in पर रिपोर्ट करें।",
    home: "होम पर जाएँ", stopped: "स्कैम शील्ड ने रोका",
    ask: "{name} से मंज़ूरी माँगें", askNote: "{name} ({relation}) को पहले इस भुगतान को मंज़ूरी देनी होगी। उन्हें यह उनके फ़ोन पर मिलेगा।",
    waiting: "{name} का इंतज़ार", waitingSub: "हमने यह भुगतान {name} के फ़ोन पर भेजा है। उनकी मंज़ूरी तक कुछ भी नहीं भेजा जाएगा।",
    callThem: "इंतज़ार करते हुए, खुद {name} को उनके पुराने नंबर पर कॉल करें।", declined: "{name} ने यह भुगतान मना कर दिया",
    approved: "{name} ने मंज़ूरी दी", approvedSub: "भुगतान के लिए अपना PIN डालें।", sent: "अनुरोध भेजा गया",
  },
  mr: {
    brand: "स्कॅम शील्ड", hold: "पेमेंट थांबवले", warn: "पैसे पाठवण्याआधी तपासा", risk: "फसवणुकीचा धोका", why: "FinPilot ने हे का थांबवले",
    whyWarn: "FinPilot ला काय दिसले", what: "काय करावे", cancel: "पेमेंट रद्द करा", cont: "मी या व्यक्तीला ओळखतो/ओळखते, पुढे चला", payAnyway: "तरीही पैसे पाठवा",
    confirm: "कोणत्याही कॉल किंवा संदेशाने मला हे पेमेंट करायला सांगितले नाही.", wait: "{s} सेकंदांत तुम्ही निर्णय घेऊ शकता",
    listen: "ऐका", hangup: "कॉल बंद करा", report: "या UPI ID ची तक्रार करा", reported: "तक्रार नोंदवली. इतरांचे रक्षण केल्याबद्दल धन्यवाद.",
    checked: "PIN आधी याच फोनवर {ms} ms मध्ये {n} तपासण्या. प्रत्येक कारण ठरलेल्या नियमातून येते, AI मधून नाही.",
    paying: "पेमेंट", to: "ला", more: "सर्व कारणे पाहा", fewer: "कमी पाहा", high: "जास्त", medium: "मध्यम",
    msg: "या पेमेंटसोबत आलेला संदेश",
    checking: "या पेमेंटची तपासणी सुरू आहे", checkingSub: "तुम्ही PIN टाकण्याआधी",
    safeTitle: "पेमेंट रद्द झाले", safeBody: "{amount} अजूनही तुमच्या खात्यात आहेत.", help: "फसवणुकीत पैसे गमावले? 1930 वर कॉल करा किंवा cybercrime.gov.in वर तक्रार करा.",
    home: "होमवर जा", stopped: "स्कॅम शील्डने थांबवले",
    ask: "{name} यांची मंजुरी घ्या", askNote: "{name} ({relation}) यांनी आधी या पेमेंटला मंजुरी द्यायला हवी. त्यांना ते त्यांच्या फोनवर मिळेल.",
    waiting: "{name} यांची वाट पाहत आहे", waitingSub: "आम्ही हे पेमेंट {name} यांच्या फोनवर पाठवले आहे. त्यांच्या मंजुरीशिवाय काहीही पाठवले जाणार नाही.",
    callThem: "वाट पाहताना, स्वतः {name} यांना तुमच्याकडे असलेल्या नंबरवर फोन करा.", declined: "{name} यांनी हे पेमेंट नाकारले",
    approved: "{name} यांनी मंजुरी दिली", approvedSub: "पैसे पाठवण्यासाठी तुमचा PIN टाका.", sent: "विनंती पाठवली",
  },
};
export const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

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

/** The FinPilot frame every Scam Shield screen shares: sage canvas, logo, product name, language switch. */
export function Frame({ lang, setLang, children }: { lang: ShieldLang; setLang: (l: ShieldLang) => void; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-background font-sans text-ink">
      <header className="flex items-center justify-between gap-3 px-4 pb-2 pt-4">
        <span className="flex items-center gap-2">
          {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
          <img src="/logo-mark.svg" alt="" className="size-7" />
          <span className="font-display text-lg font-medium leading-none">FinPilot <span className="text-graphite">{UI[lang].brand}</span></span>
        </span>
        <LangTabs lang={lang} setLang={setLang} />
      </header>
      {children}
    </div>
  );
}

export function LangTabs({ lang, setLang }: { lang: ShieldLang; setLang: (l: ShieldLang) => void }) {
  return (
    <div className="flex rounded-full border border-mist bg-white p-0.5 text-xs font-medium" role="tablist" aria-label="Language">
      {([["en", "EN"], ["hi", "हिं"], ["mr", "मरा"]] as const).map(([k, label]) => (
        <button key={k} role="tab" aria-selected={lang === k} aria-label={{ en: "English", hi: "हिंदी", mr: "मराठी" }[k]} onClick={() => setLang(k)}
          className={cn("rounded-full px-2.5 py-1 transition-colors", lang === k ? "bg-lime text-ink" : "text-graphite hover:text-ink")}>
          {label}
        </button>
      ))}
    </div>
  );
}

export const card = "rounded-card bg-white p-5 shadow-sm";

export function CheckingScreen() {
  const [lang, setLang] = useShieldLang();
  return (
    <Frame lang={lang} setLang={setLang}>
      <div className="flex flex-1 flex-col items-center justify-center gap-4 px-8 text-center">
        <span className="flex size-20 items-center justify-center rounded-full bg-sage"><ShieldCheck className="size-10 animate-pulse text-olive" /></span>
        <p className="font-display text-xl">{UI[lang].checking}</p>
        <p className="text-sm text-graphite">{UI[lang].checkingSub}</p>
      </div>
    </Frame>
  );
}

export function ShieldScreen({
  result, amount, payee, upiId, message, onCall, onHangUp, onCancel, onContinue, onReport, approver,
}: {
  result: ShieldResult; amount: number; payee: string; upiId: string; message?: string | null; onCall: boolean;
  onHangUp: () => void; onCancel: () => void; onContinue: () => void; onReport: () => Promise<void>;
  /** set when the trusted contact must approve: "continue" then asks them instead of paying */
  approver?: TrustedPerson | null;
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
  const canPay = approver ? true : hold ? left <= 0 && sure : true;
  const who = { name: approver?.name ?? "", relation: approver?.relation ?? "" };

  return (
    <Frame lang={lang} setLang={setLang}>
      <div className="flex-1 space-y-3 px-4 pb-4 pt-2">
        <section className={card}>
          <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide",
            hold ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700")}>
            {hold ? <ShieldAlert className="size-3.5" /> : <TriangleAlert className="size-3.5" />} {hold ? t.hold : t.warn}
          </span>
          <h1 className="mt-3 font-display text-[26px] leading-tight text-ink">{result.scam_type.title[lang]}</h1>
          <div className="mt-4 flex items-center gap-3 text-sm">
            <span className="text-graphite">{t.risk}</span>
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-sage">
              <div className={cn("h-full rounded-full", hold ? "bg-rose-500" : "bg-amber-400")} style={{ width: `${result.score}%` }} />
            </div>
            <span className={cn("font-semibold tnum", hold ? "text-rose-600" : "text-amber-600")}>{result.score}/100</span>
          </div>
          <div className="mt-4 flex items-center justify-between gap-3 rounded-2xl bg-fog/70 p-3 text-sm">
            <div className="min-w-0">
              <p className="truncate font-medium text-ink">{payee}</p>
              <p className="truncate text-xs text-graphite">{upiId}</p>
            </div>
            <p className="shrink-0 text-xl font-semibold tnum text-ink">{inr(amount)}</p>
          </div>
          {onCall && (
            <button onClick={onHangUp} className="mt-3 flex w-full items-center justify-center gap-2 rounded-full bg-rose-600 py-3 text-sm font-semibold text-white transition hover:bg-rose-700">
              <PhoneOff className="size-4" /> {t.hangup}
            </button>
          )}
        </section>

        <section className={card}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-ink">{hold ? t.why : t.whyWarn}</h2>
            <button onClick={() => speak(script, lang)} className="inline-flex items-center gap-1.5 rounded-full border border-mist bg-white px-3 py-1.5 text-xs text-ink hover:bg-fog">
              <Volume2 className="size-3.5" /> {t.listen}
            </button>
          </div>
          <ul className="mt-3 space-y-2">
            {reasons.map((r) => (
              <li key={r.code} className="flex items-start gap-3 rounded-2xl bg-fog/60 p-3 text-sm">
                <span className={cn("mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                  r.weight >= 30 ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700")}>{r.weight >= 30 ? t.high : t.medium}</span>
                <span className="leading-snug text-ink">{r.text[lang]}</span>
              </li>
            ))}
          </ul>
          {result.reasons.length > 3 && (
            <button onClick={() => setAll((a) => !a)} className="mt-2 text-xs font-medium text-graphite underline-offset-2 hover:underline">
              {all ? t.fewer : `${t.more} (${result.reasons.length})`}
            </button>
          )}
        </section>

        {result.scam_type.advice[lang] && (
          <section className={cn(card, "bg-tint-lime/70")}>
            <p className="text-[11px] font-semibold uppercase tracking-wide text-olive">{t.what}</p>
            <p className="mt-1.5 flex items-start gap-2 text-[15px] font-medium leading-snug text-ink"><Sparkles className="mt-0.5 size-4 shrink-0 text-olive" />{result.scam_type.advice[lang]}</p>
          </section>
        )}

        {message && (
          <section className={card}>
            <p className="flex items-center gap-1.5 text-xs font-medium text-graphite"><MessageSquareWarning className="size-4" /> {t.msg}</p>
            <p className="mt-2 rounded-2xl bg-fog/60 p-3 text-sm italic text-ink">&ldquo;{message}&rdquo;</p>
          </section>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <button disabled={reported} onClick={async () => { await onReport(); setReported(true); }}
            className={cn("inline-flex items-center gap-1.5 text-xs font-medium", reported ? "text-leaf" : "text-rose-600 hover:underline")}>
            {reported ? <ShieldCheck className="size-3.5" /> : <Flag className="size-3.5" />} {reported ? t.reported : t.report}
          </button>
        </div>
        <p className="px-1 text-[11px] leading-relaxed text-pewter">{fill(t.checked, { n: result.checked.length, ms: result.latency_ms })}</p>
      </div>

      <div className="sticky bottom-0 space-y-3 border-t border-mist bg-white/90 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-4 backdrop-blur">
        <button onClick={onCancel} className="w-full rounded-full bg-lime py-3.5 text-base font-semibold text-ink transition hover:brightness-95">{t.cancel}</button>
        {approver ? (
          <p className="flex items-start gap-2 text-xs text-graphite"><UserCheck className="mt-0.5 size-4 shrink-0 text-olive" />{fill(t.askNote, who)}</p>
        ) : hold && (
          <label className="flex items-start gap-2 text-xs text-graphite">
            <input type="checkbox" checked={sure} disabled={left > 0} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4 accent-ink" />
            <span>{left > 0 ? fill(t.wait, { s: left }) : t.confirm}</span>
          </label>
        )}
        <button disabled={!canPay} onClick={onContinue}
          className="w-full rounded-full border border-mist bg-white py-2.5 text-sm font-medium text-graphite transition hover:bg-fog disabled:opacity-40">
          {approver ? fill(t.ask, who) : hold ? t.payAnyway : t.cont}
        </button>
      </div>
    </Frame>
  );
}

/** After "Ask {name} to approve": the request is on the trusted contact's phone; the PIN only opens once they approve. */
export function WaitingScreen({ approver, amount, payee, approved, onCancel }: {
  approver: TrustedPerson; amount: number; payee: string; approved: boolean; onCancel: () => void;
}) {
  const [lang, setLang] = useShieldLang();
  const t = UI[lang];
  const who = { name: approver.name, relation: approver.relation };
  return (
    <Frame lang={lang} setLang={setLang}>
      <div className="flex flex-1 flex-col gap-3 px-4 pb-8 pt-6">
        <section className={cn(card, "flex flex-col items-center py-8 text-center")}>
          <span className={cn("flex size-20 items-center justify-center rounded-full", approved ? "bg-tint-leaf" : "bg-sage")}>
            {approved ? <UserCheck className="size-10 text-leaf" /> : <Hourglass className="size-10 animate-pulse text-olive" />}
          </span>
          <span className="mt-4 rounded-full bg-sage px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-olive">{t.sent}</span>
          <p className="mt-3 font-display text-2xl text-ink">{approved ? fill(t.approved, who) : fill(t.waiting, who)}</p>
          <p className="mt-2 text-sm text-graphite">{approved ? t.approvedSub : fill(t.waitingSub, who)}</p>
          <div className="mt-5 flex w-full items-center justify-between gap-3 rounded-2xl bg-fog/70 p-3 text-left text-sm">
            <span className="min-w-0 truncate font-medium text-ink">{payee}</span>
            <span className="shrink-0 text-lg font-semibold tnum text-ink">{inr(amount)}</span>
          </div>
        </section>
        {!approved && <p className="rounded-2xl bg-white/70 p-4 text-sm text-graphite">{fill(t.callThem, who)}</p>}
        <button onClick={onCancel} className="mt-auto w-full rounded-full bg-lime py-3.5 text-base font-semibold text-ink transition hover:brightness-95">{t.cancel}</button>
      </div>
    </Frame>
  );
}

export function SafeScreen({ amount, onHome, declinedBy }: { amount: number; onHome: () => void; declinedBy?: string }) {
  const [lang, setLang] = useShieldLang();
  const t = UI[lang];
  return (
    <Frame lang={lang} setLang={setLang}>
      <div className="flex flex-1 flex-col gap-3 px-4 pb-8 pt-6">
        <section className={cn(card, "flex flex-col items-center py-8 text-center")}>
          <span className="flex size-20 items-center justify-center rounded-full bg-tint-leaf"><ShieldCheck className="size-10 text-leaf" /></span>
          <span className="mt-4 rounded-full bg-sage px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-olive">{t.stopped}</span>
          <p className="mt-3 font-display text-3xl text-ink">{declinedBy ? fill(t.declined, { name: declinedBy }) : t.safeTitle}</p>
          <p className="mt-2 text-lg font-medium text-leaf tnum">{fill(t.safeBody, { amount: inr(amount) })}</p>
        </section>
        <p className="rounded-2xl bg-white/70 p-4 text-sm text-graphite">{t.help}</p>
        <button onClick={onHome} className="mt-auto w-full rounded-full bg-lime py-3.5 text-base font-semibold text-ink transition hover:brightness-95">{t.home}</button>
      </div>
    </Frame>
  );
}

/** Android-style "call in progress" bar. This is the phone's own UI (the OS reports the call in a real wallet), so it keeps the system look. */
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
          <span title="In a real wallet the phone reports the call; in this demo it is switched on by hand" className="ml-auto rounded-full bg-white/20 px-1.5 py-px text-[10px] uppercase tracking-wide">Simulated</span>
          <button onClick={onEnd} aria-label="End call" className="rounded-full bg-[#c5221f] p-1"><PhoneOff className="size-3.5" /></button>
        </div>
      )}
      {sharing && <div className="flex items-center gap-2 bg-[#c5221f] px-4 py-1 text-xs text-white"><MonitorUp className="size-3.5" /> Screen is being shared<span className="ml-auto rounded-full bg-white/20 px-1.5 py-px text-[10px] uppercase tracking-wide">Simulated</span></div>}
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
  const toggle = (on: boolean) => cn("rounded-2xl p-3 text-left text-xs font-medium transition", on ? "bg-lime text-ink" : "bg-fog/70 text-ink hover:bg-sage/60");
  return (
    <div className="fixed inset-0 z-40 flex items-end bg-ink/40 font-sans" onClick={onClose}>
      <div className="mx-auto max-h-[88dvh] w-full max-w-md overflow-y-auto rounded-t-[28px] bg-white p-5 pb-8 text-ink shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="flex items-center gap-2 font-display text-xl">
            <span className="flex size-9 items-center justify-center rounded-full bg-sage"><FlaskConical className="size-5" /></span> Scam Shield demo
          </h2>
          <button aria-label="Close" onClick={onClose} className="rounded-full p-1.5 hover:bg-fog"><X className="size-5" /></button>
        </div>
        <p className="mt-2 text-sm text-graphite">A real wallet reads these from the phone: Android tells an app when a call is active and when the screen is being recorded or shared. In this demo you switch them on yourself.</p>
        <p className="mt-4 text-[11px] font-semibold uppercase tracking-wide text-olive">The moment of payment</p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <button onClick={() => onCall(call && !call.known ? null : { label: "+91 98213 40571", known: false, startAt: 180 })} className={toggle(!!call && !call.known)}>
            <Phone className="mb-1.5 size-4" /> On a call with an unknown number
          </button>
          <button onClick={() => onCall(call?.known ? null : { label: "Maa", known: true, startAt: 40 })} className={toggle(!!call?.known)}>
            <Phone className="mb-1.5 size-4" /> On a call with a saved contact
          </button>
          <button onClick={() => onSharing(!sharing)} className={toggle(sharing)}>
            <MonitorUp className="mb-1.5 size-4" /> Screen is being shared
          </button>
        </div>
        <p className="mt-5 text-[11px] font-semibold uppercase tracking-wide text-olive">Try a scam</p>
        <ul className="mt-2 space-y-2">
          {SCENARIOS.map((s) => (
            <li key={s.key}>
              <button onClick={() => onScenario(s)} className={cn("w-full rounded-2xl p-3 text-left transition", s.safe ? "bg-tint-leaf/70 hover:bg-tint-leaf" : "bg-fog/60 hover:bg-sage/60")}>
                <span className="flex items-center justify-between gap-2 text-sm font-medium">{s.title}<span className="tnum text-graphite">{inr(s.amount)}</span></span>
                <span className="mt-0.5 block text-xs text-graphite">{s.blurb}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
