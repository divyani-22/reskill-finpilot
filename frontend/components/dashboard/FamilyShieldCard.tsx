"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { Copy, ExternalLink, UserCheck, Users } from "lucide-react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { useAsync, useUserId } from "@/lib/hooks";
import { formatCurrency } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MessageCheck } from "@/components/pay/MessageCheck";

/** Website side of Scam Shield's two extra guards: the trusted person who must approve held payments (with the link and
 * QR their phone opens), and the message / link / UPI ID checker. */
export function FamilyShieldCard() {
  const userId = useUserId();
  const { data: contact, reload } = useAsync(useCallback(() => api.trustedContact(userId), [userId]), [userId]);
  const [form, setForm] = useState({ name: "", relation: "", elder_mode: false, threshold: 5000 });
  const [editing, setEditing] = useState(false);
  const [qr, setQr] = useState("");
  const [text, setText] = useState("");
  const link = contact && typeof window !== "undefined" ? `${window.location.origin}/pay/family?t=${encodeURIComponent(contact.token)}` : "";

  useEffect(() => {
    let live = true;
    if (link) QRCode.toDataURL(link, { margin: 1, width: 200 }).then((d) => live && setQr(d)).catch(() => undefined);
    return () => { live = false; };
  }, [link]);

  function edit() {
    setForm(contact ? { name: contact.name, relation: contact.relation, elder_mode: contact.elder_mode, threshold: contact.threshold }
      : { name: "", relation: "", elder_mode: false, threshold: 5000 });
    setEditing(true);
  }
  async function save() {
    try {
      await api.setTrustedContact(userId, { ...form, name: form.name.trim(), relation: form.relation.trim() });
      setEditing(false);
      reload();
      toast.success(`${form.name.trim()} will now approve risky payments`);
    } catch {
      toast.error("Could not save the trusted person");
    }
  }
  async function toggleElder(on: boolean) {
    if (!contact) return;
    await api.setTrustedContact(userId, { name: contact.name, relation: contact.relation, elder_mode: on, threshold: contact.threshold }).catch(() => undefined);
    reload();
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
      <div className="flex flex-col gap-4 rounded-card bg-white p-5 shadow-sm lg:col-span-6">
        <div className="flex items-start gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-sage"><Users className="size-5" /></span>
          <div>
            <h2 className="font-display text-lg font-medium text-ink">Family approval</h2>
            <p className="text-sm text-graphite">When Scam Shield stops a payment, it waits for your trusted person to approve it on their phone. A scammer on the call cannot talk past them.</p>
          </div>
        </div>

        {editing || !contact ? (
          <div className="space-y-3 rounded-2xl bg-fog/60 p-4">
            <div className="grid grid-cols-2 gap-2">
              <label className="text-xs text-graphite">Name
                <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} maxLength={40} placeholder="Rishi"
                  className="mt-1 w-full rounded-xl border border-mist bg-white px-3 py-2 text-sm text-ink outline-none focus:border-ink" />
              </label>
              <label className="text-xs text-graphite">Relation
                <input value={form.relation} onChange={(e) => setForm({ ...form, relation: e.target.value })} maxLength={30} placeholder="Son"
                  className="mt-1 w-full rounded-xl border border-mist bg-white px-3 py-2 text-sm text-ink outline-none focus:border-ink" />
              </label>
            </div>
            <label className="flex items-center gap-2 text-sm text-ink">
              <input type="checkbox" checked={form.elder_mode} onChange={(e) => setForm({ ...form, elder_mode: e.target.checked })} className="size-4 accent-ink" />
              Also ask before every payment of
              <input type="number" min={100} max={100000} value={form.threshold} onChange={(e) => setForm({ ...form, threshold: Number(e.target.value) || 0 })}
                aria-label="Amount" className="w-24 rounded-lg border border-mist bg-white px-2 py-1 text-sm tnum outline-none focus:border-ink" /> or more
            </label>
            <div className="flex gap-2">
              <button disabled={!form.name.trim() || form.threshold <= 0} onClick={save} className="rounded-full bg-lime px-5 py-2 text-sm font-medium text-ink hover:brightness-95 disabled:opacity-40">Save</button>
              {contact && <button onClick={() => setEditing(false)} className="rounded-full px-4 py-2 text-sm text-graphite hover:bg-white">Cancel</button>}
            </div>
          </div>
        ) : (
          <>
            <div className="flex items-center gap-3 rounded-2xl bg-tint-lime/70 p-4">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-lime font-display text-lg font-medium text-ink">{contact.name[0]?.toUpperCase()}</span>
              <div className="min-w-0 flex-1">
                <p className="font-medium text-ink">{contact.name}{contact.relation && <span className="font-normal text-graphite"> · {contact.relation}</span>}</p>
                <p className="text-xs text-graphite">Approves every payment Scam Shield stops{contact.elder_mode ? `, and every payment of ${formatCurrency(contact.threshold)} or more` : ""}</p>
              </div>
              <button onClick={edit} className="shrink-0 rounded-full border border-mist bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-fog">Change</button>
            </div>
            <label className="flex items-center justify-between gap-3 rounded-2xl bg-fog/60 p-3 text-sm">
              <span>
                <span className="font-medium text-ink">Elder mode</span>
                <span className="block text-xs text-graphite">Ask {contact.name} before any payment of {formatCurrency(contact.threshold)} or more, even when it looks safe.</span>
              </span>
              <button role="switch" aria-checked={contact.elder_mode} aria-label="Elder mode" onClick={() => toggleElder(!contact.elder_mode)}
                className={cn("relative h-6 w-11 shrink-0 rounded-full transition", contact.elder_mode ? "bg-ink" : "bg-mist")}>
                <span className={cn("absolute top-0.5 size-5 rounded-full bg-white shadow transition-all", contact.elder_mode ? "left-[22px]" : "left-0.5")} />
              </button>
            </label>
            <div className="flex items-center gap-4 rounded-2xl border border-mist p-4">
              {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
              {qr && <img src={qr} alt={`QR code for ${contact.name}'s approval page`} className="size-28 shrink-0 rounded-xl" />}
              <div className="min-w-0 space-y-2">
                <p className="flex items-center gap-1.5 text-sm font-medium text-ink"><UserCheck className="size-4" /> {contact.name}&apos;s approval page</p>
                <p className="text-xs text-graphite">Send this link to {contact.name}, or let them scan the code. Requests reach their phone within seconds. Anyone with the link can approve, so share it only with them.</p>
                <div className="flex flex-wrap gap-2">
                  <button onClick={() => { void navigator.clipboard?.writeText(link); toast.success("Link copied"); }}
                    className="inline-flex items-center gap-1.5 rounded-full border border-mist bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-fog"><Copy className="size-3.5" /> Copy link</button>
                  <a href={link} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 rounded-full border border-mist bg-white px-3 py-1.5 text-xs font-medium text-ink hover:bg-fog"><ExternalLink className="size-3.5" /> Open</a>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      <MessageCheck className="lg:col-span-6" userId={userId} text={text} onText={setText} />
    </div>
  );
}
