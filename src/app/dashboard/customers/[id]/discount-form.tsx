"use client";
/** A member's saved discount (e.g. 20% off – friend of owner), used at every renewal. */
import { useState } from "react";
import { setMemberDiscountAction } from "@/app/dashboard/members/actions";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Spinner, inputClass } from "@/components/ui";
import { discountLabel, type Discount } from "@/lib/members/pricing";

export function DiscountForm({ customerId, saved }: { customerId: string; saved: (Discount & { reason: string | null }) | null }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Discount["kind"]>(saved?.kind ?? "percent");
  const [value, setValue] = useState(saved ? String(saved.value) : "");
  const [reason, setReason] = useState(saved?.reason ?? "");
  const { pending, message, run } = useAction();

  if (!open) {
    return (
      <p className="flex items-center justify-between gap-3 text-sm">
        <span className={saved ? "font-medium text-teal-800" : "text-slate-500"}>
          {saved ? `Discount: ${discountLabel(saved)}${saved.reason ? ` (${saved.reason})` : ""}` : "No discount"}
        </span>
        <button type="button" onClick={() => setOpen(true)} className="min-h-11 shrink-0 text-teal-700 underline">
          {saved ? "Change" : "Give discount"}
        </button>
      </p>
    );
  }

  return (
    <div className="space-y-2 rounded-lg bg-slate-50 p-3 ring-1 ring-slate-200">
      <div className="flex gap-2">
        <div className="flex shrink-0 overflow-hidden rounded-lg ring-1 ring-slate-300">
          {(["percent", "amount"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={kind === k}
              onClick={() => setKind(k)}
              className={`min-h-11 px-3 text-sm font-medium ${kind === k ? "bg-teal-700 text-white" : "bg-white text-slate-700"}`}
            >
              {k === "percent" ? "%" : "Rs"}
            </button>
          ))}
        </div>
        <input
          aria-label="Discount"
          type="number"
          inputMode="numeric"
          min={1}
          max={kind === "percent" ? 100 : undefined}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={kind === "percent" ? "e.g. 20" : "e.g. 1000"}
          className={inputClass}
        />
      </div>
      <input aria-label="Reason" value={reason} maxLength={80} onChange={(e) => setReason(e.target.value)} placeholder="Reason, e.g. friend of owner" className={inputClass} />
      <p className="text-xs text-slate-500">Used automatically every time they renew. Memberships already sold keep their price.</p>
      <ActionMessage message={message} />
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={pending || value === ""}
          onClick={() => run(() => setMemberDiscountAction(customerId, { kind, value: Number(value), reason }), () => setOpen(false))}
          className="flex-1"
        >
          {pending && <Spinner />} Save discount
        </Button>
        {saved && (
          <Button variant="secondary" disabled={pending} onClick={() => run(() => setMemberDiscountAction(customerId, null), () => setOpen(false))}>
            Remove
          </Button>
        )}
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
