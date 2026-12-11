"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Check, MonitorUp, Phone, ShieldAlert, ShieldCheck, TriangleAlert, UserCheck, X } from "lucide-react";
import { api } from "@/lib/api";
import type { ApprovalItem, GuardianInbox, ShieldLang } from "@/lib/types";
import { cn } from "@/lib/utils";
import { LangTabs, card, useShieldLang } from "@/components/pay/ScamShield";

/** The trusted contact's phone. They open the link the user shared (no login: the token in it is the key) and approve or
 * decline the payments Scam Shield held. Declining is the big, easy button; approving needs a tick first. */

const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ""));

const UI: Record<ShieldLang, Record<string, string>> = {
  en: {
    brand: "Family approval", intro: "{owner} chose you as their trusted person. When a payment looks like a scam, FinPilot asks you before any money leaves.",
    waiting: "Waiting for you", wants: "{owner} wants to pay", none: "Nothing waiting. Keep this page open: a risky payment shows up here within seconds.",
    onCall: "On a call with an unknown number", onCallKnown: "On a phone call", sharing: "Screen is being shared",
    tip: "Call {owner} before you decide. If someone is telling them to pay, decline.",
    decline: "Decline, keep the money safe", approve: "Approve", sure: "I spoke to {owner} and this payment is genuine.",
    recent: "Earlier", approved: "Approved", declined: "Declined", used: "Paid", pending: "Waiting",
    hold: "Scam Shield stopped this", warn: "Scam Shield warning", bad: "This approval link is no longer valid. Ask {owner} to send a new one.",
    missing: "Open this page from the link your family member sent you.",
  },
  hi: {
    brand: "परिवार की मंज़ूरी", intro: "{owner} ने आपको अपना भरोसेमंद व्यक्ति चुना है। जब कोई भुगतान ठगी जैसा लगे, तो पैसे जाने से पहले FinPilot आपसे पूछता है।",
    waiting: "आपका इंतज़ार", wants: "{owner} भुगतान करना चाहते हैं", none: "अभी कुछ नहीं है। यह पेज खुला रखें: कोई जोखिम भरा भुगतान कुछ ही सेकंड में यहाँ दिखेगा।",
    onCall: "अनजान नंबर से कॉल पर", onCallKnown: "फ़ोन कॉल पर", sharing: "स्क्रीन शेयर हो रही है",
    tip: "फ़ैसला करने से पहले {owner} को कॉल करें। अगर कोई उनसे भुगतान करवा रहा है, तो मना करें।",
    decline: "मना करें, पैसे सुरक्षित रखें", approve: "मंज़ूरी दें", sure: "मैंने {owner} से बात की है और यह भुगतान सही है।",
    recent: "पहले के", approved: "मंज़ूर", declined: "मना किया", used: "भुगतान हुआ", pending: "इंतज़ार",
    hold: "स्कैम शील्ड ने इसे रोका", warn: "स्कैम शील्ड चेतावनी", bad: "यह लिंक अब मान्य नहीं है। {owner} से नया लिंक माँगें।",
    missing: "यह पेज अपने परिवार के सदस्य के भेजे लिंक से खोलें।",
  },
  mr: {
    brand: "कुटुंबाची मंजुरी", intro: "{owner} यांनी तुम्हाला त्यांची विश्वासू व्यक्ती म्हणून निवडले आहे. एखादे पेमेंट फसवणुकीसारखे वाटल्यास, पैसे जाण्याआधी FinPilot तुम्हाला विचारते.",
    waiting: "तुमची वाट पाहत आहे", wants: "{owner} यांना पैसे पाठवायचे आहेत", none: "सध्या काहीही नाही. हे पेज उघडे ठेवा: धोकादायक पेमेंट काही सेकंदांत इथे दिसेल.",
    onCall: "अनोळखी नंबरवरून कॉलवर", onCallKnown: "फोन कॉलवर", sharing: "स्क्रीन शेअर होत आहे",
    tip: "निर्णय घेण्याआधी {owner} यांना फोन करा. कोणी त्यांना पैसे पाठवायला सांगत असेल, तर नकार द्या.",
    decline: "नकार द्या, पैसे सुरक्षित ठेवा", approve: "मंजुरी द्या", sure: "मी {owner} यांच्याशी बोललो/बोलले आहे आणि हे पेमेंट खरे आहे.",
    recent: "आधीचे", approved: "मंजूर", declined: "नाकारले", used: "पैसे गेले", pending: "वाट पाहत",
    hold: "स्कॅम शील्डने हे थांबवले", warn: "स्कॅम शील्ड इशारा", bad: "ही लिंक आता वैध नाही. {owner} यांच्याकडे नवीन लिंक मागा.",
    missing: "हे पेज तुमच्या कुटुंबातील व्यक्तीने पाठवलेल्या लिंकवरून उघडा.",
  },
};

function Request({ item, owner, lang, token, onDone }: { item: ApprovalItem; owner: string; lang: ShieldLang; token: string; onDone: () => void }) {
  const t = UI[lang];
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const s = item.shield;
  const hold = s?.decision === "HOLD";
  async function decide(d: "approve" | "decline") {
    setBusy(true);
    await api.guardianDecide(token, item.id, d).catch(() => undefined);
    setBusy(false);
    onDone();
  }
  return (
    <section className={cn(card, "space-y-4")}>
      <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide",
        hold ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700")}>
        {hold ? <ShieldAlert className="size-3.5" /> : <TriangleAlert className="size-3.5" />} {hold ? t.hold : t.warn}
      </span>
      <div>
        <p className="text-sm text-graphite">{fill(t.wants, { owner })}</p>
        <p className="mt-1 font-display text-4xl font-medium tnum text-ink">{inr(item.amount)}</p>
        <p className="mt-1 text-sm font-medium text-ink">{item.payee_name} <span className="font-normal text-graphite">· {item.upi_id}</span></p>
      </div>
      {s && (
        <div className="rounded-2xl bg-fog/60 p-4">
          <p className="font-display text-lg leading-snug text-ink">{s.scam_type.title[lang]}</p>
          <ul className="mt-2 space-y-1.5">
            {s.reasons.slice(0, 3).map((r) => (
              <li key={r.code} className="flex items-start gap-2 text-sm leading-snug text-ink">
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", r.weight >= 30 ? "bg-rose-500" : "bg-amber-400")} />{r.text[lang]}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(item.context?.on_call || item.context?.screen_sharing) && (
        <div className="flex flex-wrap gap-1.5 text-xs">
          {item.context?.on_call && <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 font-medium text-rose-700"><Phone className="size-3" />{item.context.caller_known === false ? t.onCall : t.onCallKnown}</span>}
          {item.context?.screen_sharing && <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 px-2.5 py-1 font-medium text-rose-700"><MonitorUp className="size-3" />{t.sharing}</span>}
        </div>
      )}
      <p className="flex items-start gap-2 rounded-2xl bg-tint-lime/70 p-3 text-sm font-medium text-ink"><Phone className="mt-0.5 size-4 shrink-0 text-olive" />{fill(t.tip, { owner })}</p>
      <div className="space-y-3">
        <button disabled={busy} onClick={() => decide("decline")} className="flex w-full items-center justify-center gap-2 rounded-full bg-lime py-3.5 text-base font-semibold text-ink transition hover:brightness-95 disabled:opacity-50">
          <X className="size-5" /> {t.decline}
        </button>
        <label className="flex items-start gap-2 text-xs text-graphite">
          <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} className="mt-0.5 size-4 accent-ink" />
          <span>{fill(t.sure, { owner })}</span>
        </label>
        <button disabled={!sure || busy} onClick={() => decide("approve")} className="flex w-full items-center justify-center gap-2 rounded-full border border-mist bg-white py-2.5 text-sm font-medium text-graphite transition hover:bg-fog disabled:opacity-40">
          <Check className="size-4" /> {t.approve}
        </button>
      </div>
    </section>
  );
}

function Family() {
  const token = useSearchParams().get("t") ?? "";
  const [lang, setLang] = useShieldLang();
  const t = UI[lang];
  const [inbox, setInbox] = useState<GuardianInbox | null>(null);
  const [bad, setBad] = useState(false);
  const seen = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const r = await api.guardianInbox(token);
      const fresh = r.pending.some((p) => !seen.current.has(p.id));
      r.pending.forEach((p) => seen.current.add(p.id));
      if (fresh) navigator.vibrate?.([200, 100, 200]); // a new request: buzz the phone
      setInbox(r); setBad(false);
    } catch {
      setBad(true);
    }
  }, [token]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- first load, then poll
    void load();
    const id = setInterval(load, 2000);
    return () => clearInterval(id);
  }, [load]);

  const owner = inbox?.owner_name ?? "";
  return (
    <div className="min-h-dvh bg-background font-sans text-ink">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col">
        <header className="flex items-center justify-between gap-3 px-4 pb-2 pt-4">
          <span className="flex items-center gap-2">
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
            <img src="/logo-mark.svg" alt="" className="size-7" />
            <span className="font-display text-lg font-medium leading-none">FinPilot <span className="text-graphite">{t.brand}</span></span>
          </span>
          <LangTabs lang={lang} setLang={setLang} />
        </header>
        <div className="flex-1 space-y-3 px-4 pb-10 pt-2">
          {!token || bad ? (
            <section className={card}><p className="text-sm text-graphite">{token ? fill(t.bad, { owner: owner || "your family member" }) : t.missing}</p></section>
          ) : !inbox ? null : (
            <>
              <section className={cn(card, "flex items-start gap-3")}>
                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-lime"><UserCheck className="size-5 text-ink" /></span>
                <p className="text-sm text-graphite">{fill(t.intro, { owner })}</p>
              </section>
              <h1 className="px-1 pt-2 font-display text-xl font-medium">{t.waiting}{inbox.pending.length > 0 && <span className="ml-2 rounded-full bg-rose-100 px-2 py-0.5 align-middle text-sm text-rose-700">{inbox.pending.length}</span>}</h1>
              {inbox.pending.length === 0 && (
                <section className={cn(card, "flex items-center gap-3")}>
                  <ShieldCheck className="size-6 shrink-0 text-leaf" /><p className="text-sm text-graphite">{t.none}</p>
                </section>
              )}
              {inbox.pending.map((p) => <Request key={p.id} item={p} owner={owner} lang={lang} token={token} onDone={load} />)}
              {inbox.recent.length > 0 && (
                <section className={card}>
                  <h2 className="font-display text-base font-medium">{t.recent}</h2>
                  <ul className="mt-2 divide-y divide-mist">
                    {inbox.recent.map((r) => (
                      <li key={r.id} className="flex items-center gap-3 py-2.5 text-sm">
                        <span className="min-w-0 flex-1 truncate">{r.payee_name}</span>
                        <span className="tnum font-medium">{inr(r.amount)}</span>
                        <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-semibold",
                          r.status === "declined" ? "bg-tint-leaf text-leaf" : r.status === "pending" ? "bg-fog text-graphite" : "bg-amber-100 text-amber-700")}>{t[r.status]}</span>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default function FamilyPage() {
  return <Suspense fallback={null}><Family /></Suspense>;
}
