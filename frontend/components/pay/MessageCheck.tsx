"use client";

import { useState } from "react";
import { Flag, Link2, Loader2, MessageSquareText, ScanLine, ShieldAlert, ShieldCheck, Sparkles, TriangleAlert, Volume2 } from "lucide-react";
import { api } from "@/lib/api";
import type { MessageCheckResult, ShieldLang } from "@/lib/types";
import { cn } from "@/lib/utils";
import { LangTabs, speak, useShieldLang } from "@/components/pay/ScamShield";

/** Paste a message, a payment link, a UPI ID or scan a QR, and see the scam it is before paying anything. The verdict comes
 * from the same fixed rules as Scam Shield (backend scam_shield.check_message), in English, Hindi and Marathi. */

const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;

const UI: Record<ShieldLang, Record<string, string>> = {
  en: {
    title: "Check a message", sub: "Paste an SMS, WhatsApp message, payment link or UPI ID. Or scan a QR code.",
    placeholder: "Paste the message here", check: "Check it", scan: "Scan a QR", samples: "Try one",
    scam: "Scam", suspicious: "Be careful", clear: "No scam signs found",
    clearSub: "Nothing here matches a known scam. Still: never share your PIN or OTP, and you never need a PIN to receive money.",
    why: "What we found", what: "What to do", listen: "Listen", found: "In this message",
    pay: "Pay {name}", payNote: "Scam Shield checks the payment again before your PIN.", dontPay: "Do not pay. Delete the message.",
    report: "Report {upi}", reported: "Reported. Thank you.", foot: "Checked in {ms} ms with fixed rules. The message is not stored or sent to an AI.",
    again: "Check another",
  },
  hi: {
    title: "संदेश जाँचें", sub: "SMS, WhatsApp संदेश, भुगतान लिंक या UPI ID पेस्ट करें। या QR कोड स्कैन करें।",
    placeholder: "संदेश यहाँ पेस्ट करें", check: "जाँचें", scan: "QR स्कैन करें", samples: "उदाहरण",
    scam: "ठगी", suspicious: "सावधान रहें", clear: "ठगी के कोई संकेत नहीं मिले",
    clearSub: "इसमें किसी जानी-पहचानी ठगी से मेल नहीं मिला। फिर भी: अपना PIN या OTP कभी न बताएँ, और पैसे पाने के लिए PIN की ज़रूरत नहीं होती।",
    why: "हमें क्या मिला", what: "क्या करें", listen: "सुनें", found: "इस संदेश में",
    pay: "{name} को भुगतान करें", payNote: "PIN से पहले स्कैम शील्ड भुगतान को फिर से जाँचेगा।", dontPay: "भुगतान न करें। संदेश डिलीट करें।",
    report: "{upi} की रिपोर्ट करें", reported: "रिपोर्ट हो गई। धन्यवाद।", foot: "{ms} ms में तय नियमों से जाँचा गया। संदेश न सेव होता है, न किसी AI को भेजा जाता है।",
    again: "दूसरा जाँचें",
  },
  mr: {
    title: "संदेश तपासा", sub: "SMS, WhatsApp संदेश, पेमेंट लिंक किंवा UPI ID पेस्ट करा. किंवा QR कोड स्कॅन करा.",
    placeholder: "संदेश इथे पेस्ट करा", check: "तपासा", scan: "QR स्कॅन करा", samples: "उदाहरणे",
    scam: "फसवणूक", suspicious: "सावध राहा", clear: "फसवणुकीची कोणतीही चिन्हे आढळली नाहीत",
    clearSub: "यात कोणत्याही ओळखीच्या फसवणुकीशी जुळणारे काही नाही. तरीही: तुमचा PIN किंवा OTP कधीही सांगू नका, आणि पैसे मिळवण्यासाठी PIN लागत नाही.",
    why: "आम्हाला काय आढळले", what: "काय करावे", listen: "ऐका", found: "या संदेशात",
    pay: "{name} यांना पैसे पाठवा", payNote: "PIN आधी स्कॅम शील्ड पेमेंट पुन्हा तपासेल.", dontPay: "पैसे पाठवू नका. संदेश डिलीट करा.",
    report: "{upi} ची तक्रार करा", reported: "तक्रार नोंदवली. धन्यवाद.", foot: "{ms} ms मध्ये ठरलेल्या नियमांनी तपासले. संदेश साठवला जात नाही किंवा AI ला पाठवला जात नाही.",
    again: "दुसरा तपासा",
  },
};
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

export const SAMPLES: { label: string; text: string }[] = [
  { label: "Bank KYC SMS", text: "Dear customer, your SBI account will be blocked today. Update your KYC now at sbi-kyc-update.xyz to avoid suspension." },
  { label: "Refund QR", text: "upi://pay?pa=amaz0n.refund@ybl&pn=Amazon%20Refund&am=4999&tn=Scan%20to%20receive%20your%20refund" },
  { label: "'New number'", text: "Hi Maa, this is my new number, my phone is broken. Please send 8000 urgently to rohan.help22@ybl, I will explain later." },
  { label: "Part-time job", text: "Part time job! Earn 3000 daily by liking YouTube videos. Pay Rs 500 registration fee to taskhr.pay@ybl to start." },
  { label: "Bill split", text: "Dinner was 1,200 total, your share is 400. Send to rahul@demo when you can." },
];

export function MessageCheck({ userId, code, text, onText, onScan, onPay, className }: {
  userId: string; code?: string;
  text: string; onText: (t: string) => void;
  /** opens the phone's QR scanner; the scanned code comes back through onText */
  onScan?: () => void;
  /** go to the payment screen with this payee; the message travels with it so Scam Shield sees it too */
  onPay?: (target: NonNullable<MessageCheckResult["target"]>, message: string) => void;
  className?: string;
}) {
  const [lang, setLang] = useShieldLang();
  const t = UI[lang];
  const [result, setResult] = useState<MessageCheckResult | null>(null);
  const [checked, setChecked] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reported, setReported] = useState(false);

  async function run(value = text) {
    const v = value.trim();
    if (!v) return;
    setBusy(true); setError(""); setReported(false);
    try {
      setResult(await api.checkMessage(userId, v, code));
      setChecked(v);
    } catch {
      setError("Could not check right now. Try again.");
    } finally {
      setBusy(false);
    }
  }
  const stale = result && checked !== text.trim();
  const r = stale ? null : result;
  const tone = r?.verdict === "scam" ? "rose" : r?.verdict === "suspicious" ? "amber" : "leaf";
  const script = r ? [r.verdict === "clear" ? t.clear : r.scam_type.title[lang], r.reasons[0]?.text[lang], r.scam_type.advice[lang]].filter(Boolean).join(". ") : "";
  const upi = r?.upi_ids[0];

  return (
    <div className={cn("space-y-3", className)}>
      <section className="rounded-card bg-white p-5 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sage"><MessageSquareText className="size-5" /></span>
            <h2 className="font-display text-lg font-medium leading-tight text-ink">{t.title}</h2>
          </div>
          <LangTabs lang={lang} setLang={setLang} />
        </div>
        <p className="mt-2 text-sm text-graphite">{t.sub}</p>
        <textarea value={text} onChange={(e) => onText(e.target.value)} rows={4} maxLength={4000} placeholder={t.placeholder}
          aria-label={t.placeholder}
          className="mt-3 w-full resize-none rounded-2xl border border-mist bg-fog/40 p-3 text-sm text-ink outline-none placeholder:text-pewter focus:border-ink" />
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-olive">{t.samples}</span>
          {SAMPLES.map((s) => (
            <button key={s.label} onClick={() => { onText(s.text); void run(s.text); }}
              className="rounded-full border border-mist bg-white px-2.5 py-1 text-xs text-graphite transition hover:bg-fog hover:text-ink">{s.label}</button>
          ))}
        </div>
        <div className="mt-4 flex gap-2">
          <button disabled={!text.trim() || busy} onClick={() => run()}
            className="flex flex-1 items-center justify-center gap-2 rounded-full bg-lime py-3 text-sm font-semibold text-ink transition hover:brightness-95 disabled:opacity-40">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />} {t.check}
          </button>
          {onScan && (
            <button onClick={onScan} className="flex items-center gap-2 rounded-full border border-mist bg-white px-4 text-sm font-medium text-ink transition hover:bg-fog">
              <ScanLine className="size-4" /> {t.scan}
            </button>
          )}
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-rose-700">{error}</p>}
      </section>

      {r && (
        <section className="rounded-card bg-white p-5 shadow-sm" aria-live="polite">
          <div className="flex items-start justify-between gap-2">
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide",
              tone === "rose" ? "bg-rose-100 text-rose-700" : tone === "amber" ? "bg-amber-100 text-amber-700" : "bg-tint-leaf text-leaf")}>
              {tone === "rose" ? <ShieldAlert className="size-3.5" /> : tone === "amber" ? <TriangleAlert className="size-3.5" /> : <ShieldCheck className="size-3.5" />}
              {t[r.verdict]}
            </span>
            <button onClick={() => speak(script, lang)} className="inline-flex items-center gap-1.5 rounded-full border border-mist bg-white px-3 py-1.5 text-xs text-ink hover:bg-fog">
              <Volume2 className="size-3.5" /> {t.listen}
            </button>
          </div>
          <h3 className="mt-3 font-display text-2xl leading-tight text-ink">{r.verdict === "clear" ? t.clear : r.scam_type.title[lang]}</h3>
          {r.verdict !== "clear" && (
            <div className="mt-3 h-2 overflow-hidden rounded-full bg-sage">
              <div className={cn("h-full rounded-full", tone === "rose" ? "bg-rose-500" : "bg-amber-400")} style={{ width: `${r.score}%` }} />
            </div>
          )}
          {r.verdict === "clear" ? (
            <p className="mt-2 text-sm text-graphite">{t.clearSub}</p>
          ) : (
            <>
              <p className="mt-4 text-sm font-medium text-ink">{t.why}</p>
              <ul className="mt-2 space-y-2">
                {r.reasons.map((x) => (
                  <li key={x.code} className="flex items-start gap-3 rounded-2xl bg-fog/60 p-3 text-sm">
                    <span className={cn("mt-0.5 size-2 shrink-0 rounded-full", x.weight >= 30 ? "bg-rose-500" : "bg-amber-400")} />
                    <span className="leading-snug text-ink">{x.text[lang]}</span>
                  </li>
                ))}
              </ul>
              {r.scam_type.advice[lang] && (
                <div className="mt-3 rounded-2xl bg-tint-lime/70 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-olive">{t.what}</p>
                  <p className="mt-1 flex items-start gap-2 text-[15px] font-medium leading-snug text-ink"><Sparkles className="mt-0.5 size-4 shrink-0 text-olive" />{r.scam_type.advice[lang]}</p>
                </div>
              )}
            </>
          )}

          {(r.upi_ids.length > 0 || r.links.length > 0 || r.amount) && (
            <div className="mt-4">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-pewter">{t.found}</p>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                {r.upi_ids.map((u) => <span key={u} className="rounded-full bg-fog px-2.5 py-1 font-mono text-ink">{u}</span>)}
                {r.links.map((l) => <span key={l} className="inline-flex items-center gap-1 rounded-full bg-fog px-2.5 py-1 font-mono text-ink"><Link2 className="size-3" />{l}</span>)}
                {r.amount ? <span className="rounded-full bg-fog px-2.5 py-1 font-medium tnum text-ink">{inr(r.amount)}</span> : null}
              </div>
            </div>
          )}

          <div className="mt-4 space-y-2">
            {r.verdict === "scam" ? (
              <p className="rounded-2xl bg-rose-50 p-3 text-center text-sm font-semibold text-rose-700">{t.dontPay}</p>
            ) : r.target && onPay ? (
              <>
                <button onClick={() => onPay(r.target!, checked)} className="w-full rounded-full border border-mist bg-white py-2.5 text-sm font-medium text-ink transition hover:bg-fog">
                  {fill(t.pay, { name: r.target.name })}
                </button>
                <p className="text-center text-[11px] text-pewter">{t.payNote}</p>
              </>
            ) : null}
            {upi && r.verdict !== "clear" && (
              <button disabled={reported} onClick={async () => { await api.reportVpa(userId, upi, r.scam_type.title.en, code).catch(() => undefined); setReported(true); }}
                className={cn("inline-flex items-center gap-1.5 text-xs font-medium", reported ? "text-leaf" : "text-rose-600 hover:underline")}>
                {reported ? <ShieldCheck className="size-3.5" /> : <Flag className="size-3.5" />} {reported ? t.reported : fill(t.report, { upi })}
              </button>
            )}
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-pewter">{fill(t.foot, { ms: r.latency_ms })}</p>
        </section>
      )}
    </div>
  );
}
