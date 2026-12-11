"use client";

import { useCallback } from "react";
import Link from "next/link";
import { Flag, PhoneCall, ShieldAlert, ShieldCheck, Smartphone, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { api, clearApiCache } from "@/lib/api";
import { DATA_CHANGED_EVENT, useAsync, useUserId } from "@/lib/hooks";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";

/** Scam Shield on the website: how many scam payments were stopped before the PIN, how much money stayed in the
 * account, and the latest payments it stopped or warned about, each one tap away from being reported. */
export function ScamShieldCard() {
  const userId = useUserId();
  const { data: stats, reload: reloadStats } = useAsync(useCallback(() => api.shieldStats(userId), [userId]), [userId]);
  const { data: reviews, reload } = useAsync(useCallback(() => api.payReviews(userId, 20), [userId]), [userId]);
  const recent = (reviews ?? []).filter((r) => r.review.shield && r.status !== "blocked").slice(0, 4);

  async function report(id: string) {
    try {
      await api.setPayReviewStatus(userId, id, "reported");
      clearApiCache();
      window.dispatchEvent(new Event(DATA_CHANGED_EVENT));
      reload();
      reloadStats();
      toast.success("Reported. The payment is marked as not authorised.");
    } catch {
      toast.error("Could not report this payment");
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-4 rounded-card bg-white p-5 shadow-sm lg:col-span-7">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="flex size-9 items-center justify-center rounded-full bg-sage"><ShieldCheck className="size-5" /></span>
            <div>
              <h2 className="font-display text-lg font-medium text-ink">Scam Shield</h2>
              <p className="text-sm text-graphite">Checks every phone payment before you enter the PIN, and stops the ones that look like scams.</p>
            </div>
          </div>
          <Link href="/pay" target="_blank" className="hidden shrink-0 items-center gap-1.5 rounded-full bg-lime px-4 py-2 text-sm font-medium text-ink hover:brightness-95 sm:inline-flex">
            <Smartphone className="size-4" /> Try it
          </Link>
        </div>

        <div className="grid grid-cols-3 gap-2">
          {[
            ["Scams stopped", stats ? String(stats.prevented) : "–"],
            ["Money kept safe", stats ? formatCurrency(stats.amount_saved) : "–"],
            ["Reported IDs", stats ? String(stats.registry_size) : "–"],
          ].map(([label, value]) => (
            <div key={label} className="rounded-2xl bg-sage/50 p-3.5">
              <p className="text-xs text-graphite">{label}</p>
              <p className="mt-1 text-2xl font-semibold tnum text-ink">{value}</p>
            </div>
          ))}
        </div>

        <div>
          <p className="mb-2 text-sm font-medium text-ink">Latest warnings</p>
          {recent.length === 0 ? (
            <p className="rounded-2xl bg-fog/60 p-4 text-center text-sm text-pewter">No scam warnings yet. Open the pay app and try a demo scam.</p>
          ) : (
            <ul className="space-y-2">
              {recent.map((r) => {
                const s = r.review.shield!;
                const stopped = r.status === "prevented";
                return (
                  <li key={r.id} className="flex items-start gap-3 rounded-2xl bg-fog/60 p-3 text-sm">
                    <span className={cn("mt-0.5 shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase",
                      stopped ? "bg-sage text-olive" : r.status === "reported" ? "bg-rose-100 text-rose-700" : "bg-amber-100 text-amber-700")}>
                      {stopped ? "Stopped" : r.status === "reported" ? "Reported" : "Paid anyway"}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-medium text-ink">{s.scam_type.title.en}</p>
                      <p className="truncate text-xs text-graphite">{r.payee_name} · {new Date(r.created_at).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" })}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="font-semibold tnum text-ink">{formatCurrency(r.amount)}</p>
                      {r.status === "open" && (
                        <button onClick={() => report(r.id)} className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium text-rose-600 hover:underline">
                          <Flag className="size-3" /> Report
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-card bg-tint-lime/60 p-5 shadow-sm lg:col-span-5">
        <p className="text-sm font-medium text-ink">How it decides</p>
        <ul className="space-y-2.5 text-sm text-ink">
          <li className="flex items-start gap-2"><PhoneCall className="mt-0.5 size-4 shrink-0 text-olive" /><span>Reads the moment you pay in: an ongoing call with an unknown number, screen sharing, and the message that sent you to pay.</span></li>
          <li className="flex items-start gap-2"><ShieldAlert className="mt-0.5 size-4 shrink-0 text-olive" /><span>Spots fake look-alike IDs and links (amaz0n, sbi-kyc-update.xyz), requests for your PIN or OTP, payees posing as police or a bank, and IDs other people reported.</span></li>
          <li className="flex items-start gap-2"><Sparkles className="mt-0.5 size-4 shrink-0 text-olive" /><span>Names the scam and explains it in English, Hindi or Marathi, read aloud. Every reason comes from a fixed rule, never from AI.</span></li>
        </ul>
        <p className="mt-auto text-[11px] text-pewter">Safe everyday payments go straight to the PIN. A held payment waits for your trusted person to approve it, or, if you have not set one, for a 10-second pause and a confirmation.</p>
      </div>
    </div>
  );
}
