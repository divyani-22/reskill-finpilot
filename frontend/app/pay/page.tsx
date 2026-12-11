"use client";

import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowLeft, AtSign, Check, Delete, FlaskConical, ImageUp, Landmark, LayoutDashboard, MessageSquareText, MessageSquareWarning, QrCode, ScanLine, Search, ShieldCheck, X } from "lucide-react";
import { api } from "@/lib/api";
import type { PayContext, PayRequest, PayResult, ShieldResult, TrustedPerson } from "@/lib/types";
import { buildUpiUri, parseUpi, type UpiTarget } from "@/lib/upi";
import { cn } from "@/lib/utils";
import { PaymentHelp, upiRef } from "@/components/pay/PaymentHelp";
import { CallBar, CheckingScreen, DemoPanel, SafeScreen, ShieldScreen, WaitingScreen, type Scenario, type SimCall } from "@/components/pay/ScamShield";
import { MessageCheck } from "@/components/pay/MessageCheck";

// FinPilot's own scan-and-pay wallet, built for a demo: no real money moves and nothing talks to a bank.
const AVATAR_TONES = ["bg-sage text-ink", "bg-tint-lime text-ink", "bg-tint-leaf text-ink", "bg-tint-sky text-ink", "bg-tint-sun text-ink", "bg-ink text-lime"];
const inr = (v: number) => `₹${v.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
type Screen = "home" | "scan" | "pay" | "upi" | "check" | "checkscan" | "checking" | "shield" | "waiting" | "safe" | "pin" | "busy" | "done" | "fail";

declare global {
  interface Window { BarcodeDetector?: new (o?: { formats: string[] }) => { detect: (s: ImageBitmapSource) => Promise<{ rawValue: string }[]> } }
}

function Avatar({ name, size = 56 }: { name: string; size?: number }) {
  const tone = AVATAR_TONES[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % AVATAR_TONES.length];
  return (
    <div className={cn("flex shrink-0 items-center justify-center rounded-full font-display font-medium", tone)} style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {name.trim()[0]?.toUpperCase() ?? "?"}
    </div>
  );
}

function Scanner({ onFound, onBack }: { onFound: (t: UpiTarget) => void; onBack: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [msg, setMsg] = useState("Point your camera at a UPI QR code");
  const [manual, setManual] = useState("");
  const done = useRef(false);

  const accept = useCallback((text: string) => {
    const t = parseUpi(text);
    if (!t) { setMsg("That is not a UPI QR code. Try another."); return false; }
    if (!done.current) { done.current = true; onFound(t); }
    return true;
  }, [onFound]);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    (async () => {
      if (!window.BarcodeDetector) { setMsg("This browser cannot scan live. Use a photo of the QR, or type the UPI ID."); return; }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (video.current) { video.current.srcObject = stream; await video.current.play(); }
        const det = new window.BarcodeDetector!({ formats: ["qr_code"] });
        timer = setInterval(async () => {
          if (!video.current || done.current || video.current.readyState < 2) return;
          const hits = await det.detect(video.current).catch(() => []);
          if (hits[0]) accept(hits[0].rawValue);
        }, 250);
      } catch {
        setMsg("Camera blocked or unavailable. Use a photo of the QR, or type the UPI ID.");
      }
    })();
    return () => { clearInterval(timer); stream?.getTracks().forEach((t) => t.stop()); };
  }, [accept]);

  async function fromPhoto(f: File | undefined) {
    if (!f || !window.BarcodeDetector) return setMsg("Photo scanning is not supported in this browser. Type the UPI ID instead.");
    const hits = await new window.BarcodeDetector({ formats: ["qr_code"] }).detect(await createImageBitmap(f)).catch(() => []);
    if (!hits[0]) setMsg("No QR code found in that photo.");
    else accept(hits[0].rawValue);
  }

  return (
    <div className="fixed inset-0 z-10 flex flex-col bg-black text-white">
      <div className="flex items-center gap-3 p-4">
        <button aria-label="Back" onClick={onBack} className="rounded-full p-2 active:bg-white/15"><ArrowLeft className="size-6" /></button>
        <span className="font-display text-lg">Scan a UPI QR code</span>
      </div>
      <div className="relative flex flex-1 items-center justify-center overflow-hidden">
        <video ref={video} playsInline muted className="absolute inset-0 h-full w-full object-cover" />
        <div className="relative size-64">
          {["left-0 top-0 border-l-4 border-t-4 rounded-tl-2xl", "right-0 top-0 border-r-4 border-t-4 rounded-tr-2xl", "left-0 bottom-0 border-l-4 border-b-4 rounded-bl-2xl", "right-0 bottom-0 border-r-4 border-b-4 rounded-br-2xl"].map((c) => (
            <span key={c} className={cn("absolute size-10 border-lime", c)} />
          ))}
          <ScanLine className="absolute inset-0 m-auto size-10 animate-pulse text-white/60" />
        </div>
      </div>
      <div className="flex flex-col gap-3 bg-black/80 p-4 pb-8">
        <p role="status" className="text-center text-sm text-white/80">{msg}</p>
        <label className="flex cursor-pointer items-center justify-center gap-2 rounded-full border border-white/30 py-3 text-sm font-medium active:bg-white/15">
          <ImageUp className="size-5" /> Upload from gallery
          <input type="file" accept="image/*" className="hidden" onChange={(e) => fromPhoto(e.target.files?.[0])} />
        </label>
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); accept(manual); }}>
          <input value={manual} onChange={(e) => setManual(e.target.value)} placeholder="or type a UPI ID, e.g. chai@demo" autoCapitalize="none" autoCorrect="off" className="min-w-0 flex-1 rounded-full bg-white/15 px-4 py-3 text-sm outline-none placeholder:text-white/50" />
          <button className="rounded-full bg-lime px-5 text-sm font-medium text-ink">Go</button>
        </form>
      </div>
    </div>
  );
}

function PinPad({ bank, amount, payee, onSubmit, onBack }: { bank: string; amount: number; payee: string; onSubmit: () => void; onBack: () => void }) {
  const [pin, setPin] = useState("");
  const keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"];
  const press = (k: string) => setPin((p) => (k === "⌫" ? p.slice(0, -1) : p.length < 6 ? p + k : p));
  return (
    <div className="flex min-h-dvh flex-col">
      <div className="flex items-center gap-3 p-4">
        <button aria-label="Cancel" onClick={onBack} className="rounded-full p-2 active:bg-black/10"><X className="size-6" /></button>
        <span className="text-sm text-graphite">{bank}</span>
      </div>
      <div className="px-6 pt-4 text-center">
        <p className="text-sm text-graphite">Paying {payee}</p>
        <p className="mt-1 font-display text-4xl font-medium text-ink">{inr(amount)}</p>
        <p className="mt-8 text-base font-medium text-ink">Enter UPI PIN</p>
        <div className="mt-4 flex justify-center gap-3" aria-label={`${pin.length} digits entered`}>
          {[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className={cn("size-3.5 rounded-full border-2", i < pin.length ? "border-ink bg-ink" : "border-mist")} />)}
        </div>
        <p className="mt-3 text-xs text-graphite">Demo: any 4 to 6 digits works</p>
      </div>
      <div className="mt-auto grid grid-cols-3 gap-px bg-fog pb-[env(safe-area-inset-bottom)]">
        {keys.map((k, i) => (
          <button key={i} disabled={!k} onClick={() => press(k)} aria-label={k === "⌫" ? "Delete" : k || undefined} className="flex h-16 items-center justify-center bg-white text-2xl text-ink active:bg-fog">
            {k === "⌫" ? <Delete className="size-6" /> : k}
          </button>
        ))}
        <button disabled={pin.length < 4} onClick={onSubmit} className="col-span-3 flex h-14 items-center justify-center gap-2 bg-lime text-base font-medium text-ink disabled:opacity-40">
          <Check className="size-5" /> Pay {inr(amount)}
        </button>
      </div>
    </div>
  );
}

const PEOPLE = [
  { name: "Aarav", upiId: "aarav@demo" }, { name: "Meera", upiId: "meera@demo" }, { name: "Rahul", upiId: "rahul@demo" },
  { name: "Sneha", upiId: "sneha@demo" }, { name: "Karan", upiId: "karan@demo" },
];
const BUSINESSES = [
  { name: "Sharma Tea Stall", upiId: "sharmatea@demo" }, { name: "Fresh Basket", upiId: "freshbasket@demo" },
  { name: "Swiggy Instamart", upiId: "instamart@demo" }, { name: "Apollo Pharmacy", upiId: "apollo@demo" },
];
const BANK = "Priya Checking - HDFC";

function Snack({ text }: { text: string }) {
  return <div role="status" className="fixed inset-x-4 bottom-6 z-20 mx-auto max-w-sm rounded-2xl bg-ink px-4 py-3 text-sm text-white">{text}</div>;
}

const PAIR_KEY = "finpilot:pay_pair";

/** Which account the phone pays into: the pairing link (?u=&pair=) from the website's dashboard, remembered across launches; else the demo persona. */
function usePairing(u: string | null, pair: string | null): { userId: string; code?: string } {
  const [saved, setSaved] = useState<{ u: string; code: string } | null>(null);
  useEffect(() => {
    try {
      if (u && pair) window.localStorage.setItem(PAIR_KEY, JSON.stringify({ u, code: pair }));
      const raw = window.localStorage.getItem(PAIR_KEY);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
      setSaved(raw ? JSON.parse(raw) : null);
    } catch {
      setSaved(u && pair ? { u, code: pair } : null);
    }
  }, [u, pair]);
  if (u && pair) return { userId: u, code: pair };
  if (saved) return { userId: saved.u, code: saved.code };
  return { userId: u || "demo-priya" };
}

function PayApp() {
  const params = useSearchParams();
  const { userId, code } = usePairing(params.get("u"), params.get("pair"));
  const [history, setHistory] = useState<{ id: string; merchant: string; amount: number; date: string }[]>([]);
  const loadHistory = useCallback(() => {
    api.payHistory(userId, code).then(setHistory).catch(() => setHistory([]));
  }, [userId, code]);
  useEffect(() => {
    loadHistory();
    const id = setInterval(loadHistory, 4000); // picks up payments made on another device or edits from the website
    return () => clearInterval(id);
  }, [loadHistory]);
  const [screen, setScreen] = useState<Screen>("home");
  const [target, setTarget] = useState<UpiTarget | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [result, setResult] = useState<PayResult | null>(null);
  const [error, setError] = useState("");
  const [snack, setSnack] = useState("");
  const [upiText, setUpiText] = useState("");
  const [help, setHelp] = useState(false);
  // Scam Shield: the moment of payment (simulated call / screen share), the warning shown and which one the user accepted
  const [call, setCall] = useState<SimCall | null>(null);
  const [sharing, setSharing] = useState(false);
  const [demo, setDemo] = useState(false);
  const [source, setSource] = useState<PayContext["source"]>("upi_id");
  const [message, setMessage] = useState<string | null>(null);
  const [shield, setShield] = useState<ShieldResult | null>(null);
  const [ack, setAck] = useState<PayRequest["shield_ack"]>("none");
  const [stats, setStats] = useState<{ prevented: number; amount_saved: number } | null>(null);
  // Family approval: who must approve a held payment, the request sent to them and its answer
  const [approver, setApprover] = useState<TrustedPerson | null>(null);
  const [approvalId, setApprovalId] = useState<string | null>(null);
  const [approved, setApproved] = useState(false);
  const [declinedBy, setDeclinedBy] = useState("");
  const [checkText, setCheckText] = useState("");
  useEffect(() => {
    if (screen !== "waiting" || !approvalId) return;
    let live = true;
    const tick = async () => {
      const s = await api.approvalStatus(userId, approvalId, code).catch(() => null);
      if (!live || !s) return;
      if (s.status === "approved") {
        setApproved(true);
        setTimeout(() => { if (live) setScreen("pin"); }, 1400);
      } else if (s.status === "declined") {
        setDeclinedBy(approver?.name ?? "");
        setScreen("safe");
      }
    };
    const id = setInterval(tick, 1500);
    return () => { live = false; clearInterval(id); };
  }, [screen, approvalId, userId, code, approver]);
  useEffect(() => {
    if (screen === "home") api.shieldStats(userId, code).then(setStats).catch(() => setStats(null));
  }, [screen, userId, code]);

  const found = useCallback((t: UpiTarget, src: PayContext["source"] = "upi_id") => {
    setTarget(t); setAmount(t.amount ? String(t.amount) : ""); setNote(t.note ?? ""); setSource(src); setMessage(null); setScreen("pay");
    setApprover(null); setApprovalId(null); setApproved(false); setDeclinedBy("");
  }, []);
  const scanned = useCallback((t: UpiTarget) => found(t, "qr"), [found]);
  const toast = (m: string) => { setSnack(m); setTimeout(() => setSnack(""), 2200); };
  const amt = Number(amount);
  const valid = amt > 0 && amt <= 100_000;

  const request = (): PayRequest => ({
    payee_name: target!.name, upi_id: target!.upiId, amount: amt, note: note || undefined,
    context: { on_call: !!call, caller_known: call ? call.known : null, screen_sharing: sharing, source, message },
  });

  function scenario(s: Scenario) {
    setDemo(false);
    setCall(s.call ?? null);
    setSharing(!!s.sharing);
    setTarget(s.target); setAmount(String(s.amount)); setNote(s.note ?? ""); setSource(s.source ?? "upi_id"); setMessage(s.message ?? null);
    setApprover(null); setApprovalId(null); setApproved(false); setDeclinedBy("");
    setScreen("pay");
  }

  /** Before the PIN: ask Scam Shield. ALLOW goes straight to the PIN; WARN and HOLD show why. */
  async function precheck() {
    if (!target) return;
    setScreen("checking");
    try {
      const [r] = await Promise.all([api.payPrecheck(userId, request(), code), new Promise((ok) => setTimeout(ok, 450))]);
      if (r.decision === "ALLOW" && !r.approval.required) { setAck("none"); setScreen("pin"); return; }
      setShield(r);
      setApprover(r.approval.required ? r.approval.contact : null);
      setScreen("shield");
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      setError(!m || m.startsWith("API ") || /fetch|network/i.test(m) ? "Could not reach the bank. The payment was not made and no money was sent." : m);
      setScreen("fail");
    }
  }

  /** Held payment and a trusted contact: send it to them instead of paying. */
  async function askApproval() {
    if (!shield) return;
    window.speechSynthesis?.cancel();
    setAck(shield.decision === "HOLD" ? "hold" : "warn");
    try {
      const r = await api.askApproval(userId, request(), code);
      setApprovalId(r.id); setApproved(false); setScreen("waiting");
    } catch (e) {
      setError(e instanceof Error && !e.message.startsWith("API ") ? e.message : "Could not reach your trusted contact. The payment was not made.");
      setScreen("fail");
    }
  }

  async function cancelFromShield() {
    window.speechSynthesis?.cancel();
    await api.shieldCancel(userId, request(), code).catch(() => undefined);
    setScreen("safe");
  }

  async function pay() {
    if (!target) return;
    if (!navigator.onLine) { setError("No internet connection. The payment was not made and no money was sent."); setScreen("fail"); return; }
    setHelp(false);
    setScreen("busy");
    try {
      const [r] = await Promise.all([api.pay(userId, { ...request(), shield_ack: ack, approval_id: approvalId ?? undefined }, code), new Promise((ok) => setTimeout(ok, 1200))]);
      setResult(r);
      setScreen("done");
      loadHistory();
    } catch (e) {
      const m = e instanceof Error ? e.message : "";
      // a thrown network error or a 5xx means the bank/server could not be reached; a 4xx message is the reason the payment was refused
      setError(!m || m.startsWith("API ") || /fetch|network/i.test(m) ? "Could not reach the bank. The payment was not made and no money was sent." : m);
      setScreen("fail");
    }
  }

  const bar = <CallBar call={call} sharing={sharing} onEnd={() => { setCall(null); setSharing(false); }} />;
  return <>{bar}{view()}{demo && <DemoPanel call={call} sharing={sharing} onCall={setCall} onSharing={setSharing} onScenario={scenario} onClose={() => setDemo(false)} />}</>;

  function view() {
  if (screen === "scan") return <Scanner onFound={scanned} onBack={() => setScreen("home")} />;

  if (screen === "checking" && target) return <CheckingScreen />;
  if (screen === "shield" && shield && target) {
    return (
      <ShieldScreen result={shield} amount={amt} payee={target.name} upiId={target.upiId} message={message} onCall={!!call}
        onHangUp={() => { setCall(null); setSharing(false); }} onCancel={cancelFromShield}
        approver={approver}
        onContinue={approver ? askApproval : () => { window.speechSynthesis?.cancel(); setAck(shield.decision === "HOLD" ? "hold" : "warn"); setScreen("pin"); }}
        onReport={async () => { await api.reportVpa(userId, target.upiId, shield.scam_type.title.en, code).catch(() => undefined); }} />
    );
  }
  if (screen === "waiting" && approver && target) {
    return <WaitingScreen approver={approver} amount={amt} payee={target.name} approved={approved} onCancel={cancelFromShield} />;
  }
  if (screen === "safe") return <SafeScreen amount={amt} declinedBy={declinedBy || undefined} onHome={() => { setScreen("home"); setTarget(null); setShield(null); setDeclinedBy(""); }} />;

  if (screen === "checkscan") return <Scanner onFound={(t) => { setCheckText(buildUpiUri(t)); setScreen("check"); }} onBack={() => setScreen("check")} />;
  if (screen === "check") {
    return (
      <div className="min-h-dvh pb-10">
        <header className="flex items-center gap-2 px-4 pb-2 pt-4">
          <button aria-label="Back" onClick={() => setScreen("home")} className="rounded-full p-2 active:bg-black/10"><ArrowLeft className="size-6" /></button>
          <span className="font-display text-lg font-medium">FinPilot <span className="text-graphite">Pay</span></span>
        </header>
        <MessageCheck className="px-4" userId={userId} code={code} text={checkText} onText={setCheckText} onScan={() => setScreen("checkscan")}
          onPay={(t, text) => { found({ name: t.name, upiId: t.upi_id, amount: t.amount ?? undefined, note: t.note ?? undefined }, text.startsWith("upi://") ? "qr" : "link"); setMessage(text.startsWith("upi://") ? null : text); }} />
      </div>
    );
  }
  if (screen === "pin" && target) return <PinPad bank={BANK} amount={amt} payee={target.name} onSubmit={pay} onBack={() => setScreen("pay")} />;

  if (screen === "busy") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-4">
        <div className="size-14 animate-spin rounded-full border-4 border-mist border-t-lime-dark" />
        <p className="text-graphite">Paying {inr(amt)}…</p>
      </div>
    );
  }

  if (screen === "done" && result) {
    return (
      <div className="flex min-h-dvh flex-col px-6 pt-20 text-ink">
        <div className="flex size-16 items-center justify-center rounded-full bg-lime"><Check className="size-9 text-ink" strokeWidth={3} /></div>
        <p className="mt-6 text-lg text-graphite">Paid to {result.payee_name}</p>
        <p className="text-sm text-graphite">{result.upi_id}</p>
        <p className="tnum mt-2 font-display text-5xl font-medium">{inr(result.amount)}</p>
        <p className="mt-2 text-xs text-graphite">{new Date(result.paid_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>
        <div className="mt-6 rounded-card bg-white p-5 text-sm shadow-sm">
          <p className="text-graphite">From</p>
          <p className="font-medium">{result.account}</p>
          <p className="mt-3 text-graphite">UPI transaction ID</p>
          <p className="font-medium">{upiRef(result.id)}</p>
        </div>
        <button onClick={() => setHelp((h) => !h)} className="mt-3 text-left text-sm font-medium text-ink underline">{help ? "Hide refund help" : "Need a refund or want to cancel?"}</button>
        {help && <div className="mt-2"><PaymentHelp payee={result.payee_name} amount={inr(result.amount)} ref={upiRef(result.id)} account={result.account} /></div>}
        <p className="mt-3 text-xs text-graphite">Added to your FinPilot dashboard automatically.</p>
        <div className="mt-auto flex gap-3 pb-8 pt-6">
          <button onClick={() => toast("Screenshot sharing is not available in this demo")} className="flex-1 rounded-full border border-mist bg-white py-3.5 text-sm font-medium">Share screenshot</button>
          <button onClick={() => { setScreen("home"); setTarget(null); }} className="flex-1 rounded-full bg-lime py-3.5 text-sm font-medium text-ink">Done</button>
        </div>
        {snack && <Snack text={snack} />}
      </div>
    );
  }

  if (screen === "fail") {
    return (
      <div className="flex min-h-dvh flex-col items-center justify-center gap-3 px-6 text-center">
        <div className="flex size-20 items-center justify-center rounded-full bg-rose-600"><X className="size-12 text-white" strokeWidth={3} /></div>
        <p className="font-display text-xl font-medium text-ink">{/^(Insufficient|Over your)/.test(error) ? "Payment blocked" : "Payment failed"}</p>
        <p className="text-sm text-graphite">{error}</p>
        <button onClick={() => setScreen("pay")} className="mt-4 w-full rounded-full bg-lime py-3.5 text-base font-medium text-ink">Try again</button>
        <button onClick={() => setScreen("home")} className="text-sm font-medium text-graphite underline">Cancel</button>
      </div>
    );
  }

  if (screen === "pay" && target) {
    return (
      <div className="flex min-h-dvh flex-col text-ink">
        <div className="flex items-center gap-2 p-4">
          <button aria-label="Back" onClick={() => setScreen("home")} className="rounded-full p-2 active:bg-black/10"><ArrowLeft className="size-6" /></button>
          <Avatar name={target.name} size={36} />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">Paying {target.name}</p>
            <p className="truncate text-xs text-graphite">{target.upiId}</p>
          </div>
        </div>
        <div className="flex flex-1 flex-col items-center justify-center px-6">
          <div className="flex items-baseline justify-center gap-1">
            <span className="font-display text-4xl">₹</span>
            <input autoFocus inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, "").slice(0, 9))} placeholder="0" aria-label="Amount" style={{ width: `${Math.max(1, amount.length) + 0.3}ch` }} className="tnum min-w-[1ch] max-w-[70vw] bg-transparent text-center font-display text-6xl font-medium outline-none placeholder:text-steel" />
          </div>
          <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} placeholder="Add a note" className="mt-6 rounded-full bg-white px-6 py-2.5 shadow-sm text-center text-sm outline-none" />
          {amt > 100_000 && <p className="mt-3 text-xs text-rose-700">UPI limit is ₹1,00,000 per payment</p>}
          {message && (
            <div className="mt-6 w-full rounded-2xl bg-white p-3 shadow-sm text-left text-xs text-carbon">
              <p className="flex items-center gap-1.5 font-medium text-graphite"><MessageSquareWarning className="size-4" /> Message you received</p>
              <p className="mt-1">{message}</p>
            </div>
          )}
        </div>
        <div className="rounded-t-card bg-white p-5 pb-8 shadow-sm">
          <p className="text-xs text-graphite">Choose account to pay with</p>
          <div className="mt-3 flex items-center gap-3">
            <span className="flex size-10 items-center justify-center rounded-full bg-sage"><Landmark className="size-5 text-ink" /></span>
            <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{BANK}</p><p className="text-xs text-graphite">Savings account</p></div>
            <Check className="size-5 text-leaf" />
          </div>
          <button disabled={!valid} onClick={precheck} className="mt-5 w-full rounded-full bg-lime py-3.5 text-base font-medium text-ink disabled:opacity-40">
            {valid ? `Pay ${inr(amt)}` : "Enter an amount"}
          </button>
        </div>
      </div>
    );
  }

  if (screen === "upi") {
    const go = () => { const t = parseUpi(upiText.trim()); if (t) found(t); else toast("Enter a valid UPI ID, like name@bank"); };
    return (
      <div className="min-h-dvh p-4 text-ink">
        <button aria-label="Back" onClick={() => setScreen("home")} className="rounded-full p-2 active:bg-black/10"><ArrowLeft className="size-6" /></button>
        <h1 className="mt-4 px-2 font-display text-2xl font-medium">Pay to UPI ID</h1>
        <form className="mt-6 px-2" onSubmit={(e) => { e.preventDefault(); go(); }}>
          <input autoFocus value={upiText} onChange={(e) => setUpiText(e.target.value)} placeholder="name@bank" autoCapitalize="none" autoCorrect="off" className="w-full rounded-xl border border-mist bg-white px-4 py-3.5 outline-none focus:border-ink" />
          <button className="mt-6 w-full rounded-full bg-lime py-3.5 text-base font-medium text-ink">Continue</button>
        </form>
        {snack && <Snack text={snack} />}
      </div>
    );
  }

  const tiles: [string, typeof QrCode, () => void][] = [
    ["Scan QR", ScanLine, () => setScreen("scan")],
    ["Pay UPI ID", AtSign, () => setScreen("upi")],
    ["Scam demo", FlaskConical, () => setDemo(true)],
    ["Check message", MessageSquareText, () => setScreen("check")],
  ];
  return (
    <div className="min-h-dvh pb-32">
      <header className="flex items-center gap-3 px-4 pb-3 pt-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
        <img src="/logo-mark.svg" alt="" className="size-8" />
        <span className="flex-1 font-display text-xl font-medium leading-none">FinPilot <span className="text-graphite">Pay</span></span>
        <a href="/dashboard" aria-label="Open FinPilot dashboard" className="flex size-10 items-center justify-center rounded-full bg-white shadow-sm active:opacity-70"><LayoutDashboard className="size-5" /></a>
        <Avatar name="Priya" size={40} />
      </header>

      <section className="mx-4 rounded-card bg-ink p-5 text-white shadow-sm">
        <p className="font-display text-2xl font-medium leading-tight">Pay anyone, <span className="text-lime">safely</span></p>
        <p className="mt-1 text-xs text-white/60">Demo wallet. No real money moves.</p>
        <button onClick={() => setScreen("upi")} className="mt-4 flex w-full items-center gap-3 rounded-full bg-white/10 px-4 py-3 text-left text-sm text-white/70 active:bg-white/15">
          <Search className="size-4" /> Pay a UPI ID or name
        </button>
      </section>

      <section className="mx-4 mt-3 flex items-center gap-3 rounded-card bg-tint-lime/70 px-5 py-4">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-lime"><ShieldCheck className="size-5 text-ink" /></span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">Scam Shield is on</p>
          <p className="text-xs text-graphite">{stats && stats.prevented > 0 ? `${stats.prevented} scam${stats.prevented === 1 ? "" : "s"} stopped, ${inr(stats.amount_saved)} kept safe` : "Every payment is checked before your PIN"}</p>
        </div>
        <button onClick={() => setDemo(true)} aria-label="Scam Shield demo" className="shrink-0 rounded-full bg-white px-3 py-1.5 text-xs font-medium shadow-sm active:opacity-70">Try</button>
      </section>

      <section className="mx-4 mt-3 grid grid-cols-4 gap-2 rounded-card bg-white p-4 shadow-sm">
        {tiles.map(([label, Icon, fn]) => (
          <button key={label} onClick={fn} className="flex flex-col items-center gap-2 active:opacity-60">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-sage"><Icon className="size-5 text-ink" /></span>
            <span className="text-center text-xs leading-tight text-graphite">{label}</span>
          </button>
        ))}
      </section>
      <a href="/pay/qr" target="_blank" className="mx-4 mt-2 flex items-center justify-center gap-1.5 text-xs text-pewter underline-offset-2 hover:underline">
        <QrCode className="size-3.5" /> Shop QR codes to test scanning
      </a>

      <section className="mx-4 mt-3 rounded-card bg-white p-5 shadow-sm">
        <h2 className="font-display text-base font-medium">People</h2>
        <div className="mt-3 grid grid-cols-5 gap-y-4">
          {PEOPLE.map((p) => (
            <button key={p.upiId} onClick={() => found({ name: p.name, upiId: p.upiId }, "contact")} className="flex flex-col items-center gap-1.5 active:opacity-60">
              <Avatar name={p.name} size={48} /><span className="text-xs">{p.name}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="mx-4 mt-3 rounded-card bg-white p-5 shadow-sm">
        <h2 className="font-display text-base font-medium">Shops</h2>
        <div className="mt-3 grid grid-cols-4 gap-y-4">
          {BUSINESSES.map((b) => (
            <button key={b.upiId} onClick={() => found({ name: b.name, upiId: b.upiId })} className="flex flex-col items-center gap-1.5 active:opacity-60">
              <Avatar name={b.name} size={48} /><span className="line-clamp-2 px-1 text-center text-xs leading-tight">{b.name}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="mx-4 mt-3 rounded-card bg-white p-5 shadow-sm">
        <h2 className="font-display text-base font-medium">Recent payments</h2>
        <ul className="mt-2 divide-y divide-mist">
          {history.length === 0 && <li className="py-3 text-sm text-graphite">No payments yet.</li>}
          {history.map((t) => (
            <li key={t.id} className="flex items-center gap-3 py-3">
              <Avatar name={t.merchant} size={36} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{t.merchant}</p>
                <p className="text-xs text-pewter">{new Date(t.date).toLocaleDateString("en-IN", { day: "numeric", month: "short" })}</p>
              </div>
              <span className="tnum text-sm font-medium">{inr(t.amount)}</span>
            </li>
          ))}
        </ul>
      </section>

      <div className="fixed inset-x-0 bottom-0 z-10 mx-auto flex max-w-md justify-center bg-gradient-to-t from-background via-background/95 to-transparent px-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-8">
        <button onClick={() => setScreen("scan")} className="flex items-center gap-3 rounded-full bg-lime px-8 py-4 text-base font-medium text-ink shadow-lg active:scale-95">
          <ScanLine className="size-6" /> Scan &amp; pay
        </button>
      </div>
      {snack && <Snack text={snack} />}
    </div>
  );
  }
}

export default function PayPage() {
  return (
    <div className="min-h-dvh w-full bg-background font-sans text-ink">
      <div className="mx-auto w-full max-w-md"><Suspense fallback={null}><PayApp /></Suspense></div>
    </div>
  );
}
