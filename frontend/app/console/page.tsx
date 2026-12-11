"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowLeft, Code2, Flag, Gauge, Phone, Play, ShieldAlert, ShieldCheck, TriangleAlert, Users } from "lucide-react";
import { api, SHIELD_DEMO_KEY } from "@/lib/api";
import type { ConsoleFeedItem, ConsoleSummary, EvalResults, EvalSet } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The bank / wallet side of Scam Shield: every decision as it happens (from FinPilot Pay and from the API), what was
 * stopped, how fast, which scams, the shared registry of reported IDs, the measured accuracy, and the API itself. */

const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
const pct = (v: number | null | undefined) => (v == null ? "n/a" : `${(v * 100).toFixed(v >= 0.995 || v === 0 ? 0 : 1)}%`);
const card = "rounded-card bg-white p-5 shadow-sm";
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

const DECISION = {
  HOLD: { label: "Held", icon: ShieldAlert, cls: "bg-rose-100 text-rose-700" },
  WARN: { label: "Warned", icon: TriangleAlert, cls: "bg-amber-100 text-amber-700" },
  ALLOW: { label: "Allowed", icon: ShieldCheck, cls: "bg-tint-leaf text-leaf" },
} as const;
const OUTCOME: Record<string, string> = {
  cancelled: "User cancelled", paid: "Paid after warning", sent_to_family: "Sent to family", family_declined: "Family declined",
  family_approved: "Family approved", family_approved_paid: "Paid, family approved",
};

function Tile({ label, value, sub, icon: Icon, wide }: { label: string; value: string; sub?: string; icon: typeof Gauge; wide?: boolean }) {
  return (
    <div className={cn(card, "flex flex-col gap-1", wide && "col-span-2 lg:col-span-1")}>
      <p className="flex items-center gap-1.5 text-xs font-medium text-graphite"><Icon className="size-3.5" />{label}</p>
      <p className="font-display text-3xl font-medium tnum text-ink">{value}</p>
      {sub && <p className="text-xs text-pewter">{sub}</p>}
    </div>
  );
}

function Feed({ feed, onMule }: { feed: ConsoleFeedItem[]; onMule: (upi: string) => void }) {
  if (!feed.length) {
    return <p className="py-10 text-center text-sm text-graphite">No payments checked yet. Make a payment in FinPilot Pay or call the API below.</p>;
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-sm">
        <thead className="text-[11px] uppercase tracking-wide text-pewter">
          <tr className="border-b border-mist">
            <th className="py-2 pr-3 font-medium">Time</th><th className="py-2 pr-3 font-medium">Payer</th><th className="py-2 pr-3 font-medium">Payee</th>
            <th className="py-2 pr-3 text-right font-medium">Amount</th><th className="py-2 pr-3 font-medium">Decision</th>
            <th className="py-2 pr-3 font-medium">Why</th><th className="py-2 pr-3 font-medium">Outcome</th><th className="py-2 font-medium" />
          </tr>
        </thead>
        <tbody className="divide-y divide-mist">
          {feed.map((f) => {
            const d = DECISION[f.decision];
            return (
              <tr key={f.id} className="align-top">
                <td className="whitespace-nowrap py-2.5 pr-3 tnum text-graphite">{time(f.at)}<span className="mt-0.5 block text-[10px] uppercase text-pewter">{f.source === "api" ? "API" : "Wallet"} · {f.latency_ms} ms</span></td>
                <td className="py-2.5 pr-3 text-graphite">{f.payer}{f.on_call && <span className="mt-0.5 flex items-center gap-1 text-[11px] text-rose-700"><Phone className="size-3" />on a call</span>}</td>
                <td className="max-w-[180px] py-2.5 pr-3"><span className="block truncate font-medium text-ink">{f.payee_name}</span><span className="block truncate font-mono text-[11px] text-graphite">{f.upi_id}</span></td>
                <td className="py-2.5 pr-3 text-right font-medium tnum text-ink">{inr(f.amount)}</td>
                <td className="py-2.5 pr-3">
                  <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold", d.cls)}><d.icon className="size-3" />{d.label}</span>
                  {f.decision !== "ALLOW" && <span className="mt-0.5 block text-[11px] tnum text-pewter">score {f.score}</span>}
                </td>
                <td className="max-w-[260px] py-2.5 pr-3 text-xs text-ink">
                  {f.decision !== "ALLOW" ? <><span className="font-medium">{f.scam_title}</span><span className="mt-0.5 line-clamp-2 block text-graphite" title={f.top_reason}>{f.top_reason}</span></> : <span className="text-pewter">No scam signs</span>}
                </td>
                <td className="py-2.5 pr-3 text-xs text-graphite">{OUTCOME[f.outcome] ?? (f.decision === "ALLOW" ? "Went to PIN" : "Awaiting user")}</td>
                <td className="py-2.5 text-right">
                  {f.decision !== "ALLOW" && (
                    <button disabled={f.reported} onClick={() => onMule(f.upi_id)}
                      className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-1 text-[11px] font-medium",
                        f.reported ? "border-transparent text-pewter" : "border-mist text-rose-700 hover:bg-rose-50")}>
                      <Flag className="size-3" />{f.reported ? "In registry" : "Mark as mule"}
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** One measure per row, one hue: the bar's length is the count; the number sits beside it. */
function Bars({ rows }: { rows: { label: string; value: number }[] }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.length) return <p className="text-sm text-graphite">Nothing flagged yet.</p>;
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r.label} className="group" title={`${r.label}: ${r.value}`}>
          <div className="flex items-baseline justify-between gap-2 text-xs"><span className="truncate text-ink">{r.label}</span><span className="font-medium tnum text-ink">{r.value}</span></div>
          <div className="mt-1 h-2 rounded-full bg-fog"><div className="h-2 rounded-full bg-ink transition-[width] group-hover:bg-olive" style={{ width: `${(r.value / max) * 100}%` }} /></div>
        </li>
      ))}
    </ul>
  );
}

function Rates({ s, title, note }: { s: EvalSet; title: string; note: string }) {
  return (
    <div className="rounded-2xl bg-fog/60 p-4">
      <p className="text-sm font-medium text-ink">{title}</p>
      <p className="text-xs text-graphite">{s.n} cases: {s.n_scam} scams, {s.n_legit} genuine. {note}</p>
      <table className="mt-3 w-full text-left text-xs">
        <thead className="text-pewter"><tr><th className="pb-1 font-medium" /><th className="pb-1 text-right font-medium">Scams caught</th><th className="pb-1 text-right font-medium">False alarms</th><th className="pb-1 text-right font-medium">Precision</th></tr></thead>
        <tbody className="tnum">
          <tr className="border-t border-mist"><td className="py-1.5 text-graphite">Any warning</td><td className="py-1.5 text-right font-semibold text-ink">{pct(s.at_warn.recall)}</td><td className="py-1.5 text-right text-ink">{pct(s.at_warn.false_positive_rate)}</td><td className="py-1.5 text-right text-ink">{pct(s.at_warn.precision)}</td></tr>
          <tr className="border-t border-mist"><td className="py-1.5 text-graphite">Stopped (held)</td><td className="py-1.5 text-right font-semibold text-ink">{pct(s.at_hold.recall)}</td><td className="py-1.5 text-right text-ink">{pct(s.at_hold.false_positive_rate)}</td><td className="py-1.5 text-right text-ink">{pct(s.at_hold.precision)}</td></tr>
        </tbody>
      </table>
    </div>
  );
}

const SAMPLE = {
  payer_ref: "cust-20431", amount: 24999, payee_name: "SBI KYC Helpdesk", upi_id: "sbi-kyc.help@ybl", note: "KYC verification fee",
  context: { on_call: true, caller_known: false, screen_sharing: false, source: "upi_id", message: "Your SBI account will be blocked today. Pay the KYC fee." },
  known_payees: ["sharmatea@okaxis", "freshbasket@ybl"], usual_amount: 450, balance: 52000,
};

export default function ConsolePage() {
  const [s, setS] = useState<ConsoleSummary | null>(null);
  const [acc, setAcc] = useState<EvalResults | null>(null);
  const [err, setErr] = useState(false);
  const [tryOut, setTryOut] = useState<string>("");
  const [showErrors, setShowErrors] = useState(false);
  // The page's own host on the client, a placeholder on the server, so hydration matches.
  const origin = useSyncExternalStore(() => () => {}, () => window.location.origin.replace(":3000", ":8000"), () => "https://your-finpilot-host");

  const load = useCallback(() => api.consoleSummary().then((r) => { setS(r); setErr(false); }).catch(() => setErr(true)), []);
  useEffect(() => {
    void load();
    const id = setInterval(load, 2500);
    api.consoleAccuracy().then(setAcc).catch(() => undefined);
    return () => clearInterval(id);
  }, [load]);

  async function mule(upi: string) {
    await api.consoleMarkMule(upi).catch(() => undefined);
    void load();
  }
  async function tryApi() {
    setTryOut("…");
    const r = await api.shieldAssess(SAMPLE).catch((e) => ({ error: String(e) }));
    const { reasons, ...rest } = r as { reasons?: { code: string; text: { en: string } }[] };
    setTryOut(JSON.stringify({ ...rest, reasons: reasons?.map((x) => ({ code: x.code, en: x.text.en, "hi/mr": "…" })) }, null, 2));
    void load();
  }

  const t = s?.totals;
  const curl = `curl -X POST ${origin}/api/v1/assess \\
  -H "X-Api-Key: ${SHIELD_DEMO_KEY}" -H "Content-Type: application/json" \\
  -d '{"amount": 24999, "payee_name": "SBI KYC Helpdesk", "upi_id": "sbi-kyc.help@ybl",
       "context": {"on_call": true, "caller_known": false},
       "known_payees": ["sharmatea@okaxis"], "usual_amount": 450}'`;

  return (
    <div className="min-h-dvh bg-background font-sans text-ink">
      <div className="mx-auto max-w-7xl space-y-4 px-4 py-6 sm:px-6">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link href="/financial-security" aria-label="Back to FinPilot" className="rounded-full bg-white p-2 shadow-sm hover:bg-fog"><ArrowLeft className="size-5" /></Link>
            {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
            <img src="/logo-mark.svg" alt="" className="hidden size-8 sm:block" />
            <div>
              <h1 className="font-display text-xl font-medium leading-none sm:text-2xl">FinPilot Shield <span className="text-graphite">Bank console</span></h1>
              <p className="mt-1 text-xs text-graphite">Demo bank view. Every check from FinPilot Pay and from the API, live.</p>
            </div>
          </div>
          <span className={cn("inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium", err ? "bg-rose-100 text-rose-700" : "bg-white text-ink shadow-sm")}>
            <span className={cn("size-2 rounded-full", err ? "bg-rose-500" : "animate-pulse bg-leaf")} />{err ? "Backend not reachable" : "Live"}
          </span>
        </header>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
          <Tile icon={Gauge} label="Payments checked" value={t ? t.checked.toLocaleString("en-IN") : "–"} sub={t ? `${t.api} through the API` : undefined} />
          <Tile icon={ShieldAlert} label="Held before the PIN" value={t ? String(t.HOLD) : "–"} sub={t && t.checked ? `${pct(t.HOLD / t.checked)} of checks` : undefined} />
          <Tile icon={TriangleAlert} label="Warned" value={t ? String(t.WARN) : "–"} sub={t && t.checked ? `${pct(t.WARN / t.checked)} of checks` : undefined} />
          <Tile icon={ShieldCheck} label="Money kept safe" value={s ? inr(s.prevented.amount) : "–"} sub={s ? `${s.prevented.count} scam payment${s.prevented.count === 1 ? "" : "s"} stopped` : undefined} />
          <Tile wide icon={Gauge} label="Decision time, p95" value={s ? `${s.latency_ms.p95} ms` : "–"} sub={s ? `median ${s.latency_ms.p50} ms, no AI in the path` : undefined} />
        </section>

        <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className={cn(card, "lg:col-span-12")}>
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-lg font-medium">Live decisions</h2>
              {s && s.family.sent > 0 && <span className="inline-flex items-center gap-1.5 rounded-full bg-tint-lime px-2.5 py-1 text-xs text-ink"><Users className="size-3.5" />{s.family.sent} sent to family, {s.family.declined} declined</span>}
            </div>
            <div className="mt-3 max-h-[600px] overflow-y-auto"><Feed feed={s?.feed ?? []} onMule={mule} /></div>
          </div>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:col-span-12">
            <div className={card}>
              <h2 className="font-display text-lg font-medium">Scams caught, by type</h2>
              <p className="mb-3 text-xs text-graphite">Warned and held payments</p>
              <Bars rows={(s?.by_type ?? []).map((x) => ({ label: x.title, value: x.count }))} />
            </div>
            <div className={card}>
              <h2 className="font-display text-lg font-medium">Shared scam registry</h2>
              <p className="mb-3 text-xs text-graphite">IDs reported by users or marked by analysts. Every wallet and API caller holds payments to these.</p>
              <ul className="space-y-1.5 text-xs">
                {(s?.registry ?? []).slice(0, 8).map((r) => (
                  <li key={r.upi_id} className="flex items-center justify-between gap-2 rounded-xl bg-fog/60 px-3 py-2">
                    <span className="truncate font-mono text-ink">{r.upi_id}</span><span className="shrink-0 text-pewter">{r.reports} report{r.reports === 1 ? "" : "s"}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <section className={card}>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-medium">Measured accuracy</h2>
              <p className="max-w-3xl text-xs text-graphite">Run on this server from <code className="font-mono">app/eval/scam_eval.py</code>. Payments are synthetic: no public labelled UPI fraud data exists. Messages were labelled by the team. The held-out messages were written after the rules were tuned and never used to change them. Real-world accuracy needs a pilot on a bank&apos;s own labelled data.</p>
            </div>
            {acc?.messages_holdout.errors?.length ? (
              <button onClick={() => setShowErrors((v) => !v)} className="rounded-full border border-mist bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-fog">{showErrors ? "Hide" : "Show"} what it got wrong ({acc.messages_holdout.errors.length})</button>
            ) : null}
          </div>
          {!acc ? <p className="mt-3 text-sm text-graphite">Running the evaluation…</p> : (
            <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-3">
              <Rates s={acc.payments} title="Payments (synthetic)" note="Includes scams built to slip past the rules and awkward genuine payments." />
              <Rates s={acc.messages_holdout} title="Messages, held out" note="Never used for tuning. The honest number for messages." />
              <Rates s={acc.messages} title="Messages, tuning set" note="Rules were fixed on these, so this flatters." />
            </div>
          )}
          {showErrors && acc && (
            <ul className="mt-3 space-y-1.5 text-xs">
              {acc.messages_holdout.errors!.map((e, i) => (
                <li key={i} className="rounded-xl bg-fog/60 px-3 py-2"><span className={cn("mr-2 rounded-full px-2 py-0.5 font-semibold", e.label === "scam" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700")}>{e.label === "scam" ? `missed ${e.kind}` : `false alarm: ${e.kind}`}</span>{e.text}</li>
              ))}
            </ul>
          )}
        </section>

        <section className={cn(card, "grid grid-cols-1 gap-4 lg:grid-cols-2")}>
          <div>
            <h2 className="flex items-center gap-2 font-display text-lg font-medium"><Code2 className="size-5" />The API</h2>
            <p className="mt-1 text-sm text-graphite">Call it before showing the UPI PIN screen. Send the payment, what the phone knows about the moment, and a summary of history you already hold. Get back the decision, the scam named, and reasons in English, Hindi and Marathi. Nothing about the payer is stored beyond the decision.</p>
            <pre className="mt-3 overflow-x-auto rounded-2xl bg-ink p-4 text-[11px] leading-relaxed text-white/90">{curl}</pre>
            <p className="mt-2 text-[11px] text-pewter">Also <code className="font-mono">POST /api/v1/check-message</code> for SMS, links and QR contents. Demo key shown; production keys are set on the server.</p>
          </div>
          <div>
            <button onClick={tryApi} className="inline-flex items-center gap-2 rounded-full bg-lime px-4 py-2 text-sm font-medium text-ink hover:brightness-95"><Play className="size-4" />Try it: a KYC-call payment</button>
            <pre className="mt-3 max-h-80 overflow-auto rounded-2xl bg-fog/70 p-4 text-[11px] leading-relaxed text-ink">{tryOut || "The response appears here, and the payment shows up in the live feed."}</pre>
          </div>
        </section>
      </div>
    </div>
  );
}
