"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import QRCode from "qrcode";
import { ArrowRight, Building2, FlaskConical, Smartphone, Users } from "lucide-react";
import { cn } from "@/lib/utils";

/** One page for a judge or a presenter: the three screens of the Scam Shield demo, with QR codes to open the two phones,
 * a five-step script, and a plain list of what is real and what is simulated. Needs no sign-in. */

const card = "rounded-card bg-white p-5 shadow-sm";

const SCREENS = [
  { path: "/pay", icon: Smartphone, who: "Phone 1 · Priya", what: "FinPilot Pay, the wallet. Scam Shield checks every payment before the UPI PIN." },
  { path: "/pay/family?t=demo-priya-family", icon: Users, who: "Phone 2 · Rishi, her husband", what: "Her trusted contact. Held payments wait here for his approval." },
  { path: "/console", icon: Building2, who: "Laptop · the bank", what: "Bank console: every decision live, money kept safe, accuracy and the API." },
] as const;

const STEPS: { title: string; body: string }[] = [
  { title: "A scam call starts", body: "On Priya's phone tap Try (or Scam demo), then \"Fake bank KYC call\". A caller says her SBI account is blocked until she pays a ₹9,999 KYC fee." },
  { title: "Scam Shield holds the payment, before the PIN", body: "It names the scam, gives the reasons, and reads them aloud. Switch to हिंदी or मराठी and tap Listen." },
  { title: "Her husband decides", body: "Tap \"Ask Rishi to approve\". On Rishi's phone the request arrives in a second. He taps Decline, and Priya's phone shows \"Rishi declined this payment\"." },
  { title: "The bank sees it", body: "On the console the payment is at the top of the feed: held, why, \"Family declined\", and the ₹9,999 kept safe. Mark the ID as a mule and every user is protected from it." },
  { title: "Before any payment: check the message", body: "On Priya's phone tap Check message and pick the \"Bank KYC SMS\" or \"Part-time job\" sample. Then show the console's measured accuracy and the API's \"Try it\"." },
];

const REAL = [
  "The decisions: a rules engine on the server, about 1 ms per payment, the same answer every time, no AI model in the path.",
  "The reasons in English, Hindi and Marathi, written in advance and checked, never generated on the fly.",
  "The family approval between two phones, the scam registry, the bank API and the accuracy numbers.",
];
const SIMULATED = [
  "The phone call and screen sharing: switched on by hand in the demo panel. A real wallet reads them from Android.",
  "The money: demo balances; no real UPI payment is made and any PIN works.",
  "The payment test data: synthetic, because no public labelled UPI fraud data exists (see docs/evaluation.md).",
];

function Qr({ url }: { url: string }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let live = true;
    if (url) QRCode.toDataURL(url, { margin: 1, width: 220 }).then((d) => live && setSrc(d)).catch(() => undefined);
    return () => { live = false; };
  }, [url]);
  // eslint-disable-next-line @next/next/no-img-element -- a generated data URL
  return src ? <img src={src} alt={`QR code to open ${url}`} className="size-28 shrink-0 rounded-xl border border-mist" /> : <div className="size-28 shrink-0 rounded-xl bg-fog" />;
}

export default function DemoPage() {
  // The site's own address on the client (for the QR codes), empty on the server so hydration matches.
  const origin = useSyncExternalStore(() => () => {}, () => window.location.origin, () => "");
  const local = /localhost|127\.0\.0\.1/.test(origin);

  return (
    <div className="min-h-dvh bg-background font-sans text-ink">
      <div className="mx-auto max-w-5xl space-y-4 px-4 py-8 sm:px-6">
        <header className="flex flex-wrap items-center gap-3">
          {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
          <img src="/logo-mark.svg" alt="" className="size-9" />
          <div>
            <h1 className="font-display text-3xl font-medium leading-tight">FinPilot Shield</h1>
            <p className="text-sm text-graphite">Stops UPI scam payments before the PIN, and explains why in your language.</p>
          </div>
        </header>

        <section className={cn(card, "bg-ink text-white")}>
          <p className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-lime"><FlaskConical className="size-4" />Demo in 3 screens, about 3 minutes, no sign-in</p>
          <p className="mt-2 text-sm text-white/80">Open Priya&apos;s phone and Rishi&apos;s phone on two phones (scan the codes) or in two browser windows, and the bank console on a laptop.</p>
          {local && <p className="mt-2 text-xs text-white/60">You are on localhost: phones can only open these codes on the deployed site.</p>}
        </section>

        <section className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {SCREENS.map((s) => (
            <div key={s.path} className={cn(card, "flex flex-col gap-3")}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="flex items-center gap-2 font-display text-lg font-medium"><s.icon className="size-5" />{s.who}</p>
                  <p className="mt-1 text-sm text-graphite">{s.what}</p>
                </div>
              </div>
              <div className="mt-auto flex items-end justify-between gap-3">
                <Link href={s.path} target="_blank" className="inline-flex items-center gap-1.5 rounded-full bg-lime px-4 py-2 text-sm font-medium text-ink hover:brightness-95">
                  Open <ArrowRight className="size-4" />
                </Link>
                {origin && <Qr url={origin + s.path} />}
              </div>
            </div>
          ))}
        </section>

        <section className={card}>
          <h2 className="font-display text-xl font-medium">The script</h2>
          <ol className="mt-3 space-y-3">
            {STEPS.map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-sage font-display text-sm font-medium tnum">{i + 1}</span>
                <div><p className="font-medium">{s.title}</p><p className="text-sm text-graphite">{s.body}</p></div>
              </li>
            ))}
          </ol>
        </section>

        <section className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className={card}>
            <h2 className="font-display text-lg font-medium">Real in this demo</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-graphite">{REAL.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
          <div className={card}>
            <h2 className="font-display text-lg font-medium">Simulated</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm text-graphite">{SIMULATED.map((r) => <li key={r}>{r}</li>)}</ul>
          </div>
        </section>

        <p className="pb-4 text-center text-xs text-pewter">
          The rest of FinPilot (budgets, forecasts, tax and more) is at <Link href="/login" className="underline">sign-in</Link>, under &quot;Explore Demo App&quot;.
        </p>
      </div>
    </div>
  );
}
