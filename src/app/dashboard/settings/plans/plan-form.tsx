"use client";
/** Add or edit a membership plan (name, length in months, price). */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { createPlanAction, updatePlanAction } from "../actions";

interface Values {
  name: string;
  durationMonths: string;
  pricePkr: string;
  active: boolean;
}

export function PlanForm({ id, initial }: { id?: string; initial?: Values }) {
  const router = useRouter();
  const [v, setV] = useState<Values>(initial ?? { name: "", durationMonths: "1", pricePkr: "", active: true });
  const { pending, message, run } = useAction();
  const set = <K extends keyof Values>(k: K, value: Values[K]) => setV((x) => ({ ...x, [k]: value }));
  const prefix = id ? `pl-${id.slice(0, 8)}` : "pl-new";

  function submit() {
    const payload = { name: v.name, durationMonths: Number(v.durationMonths), pricePkr: Number(v.pricePkr) };
    if (id) run(() => updatePlanAction(id, { ...payload, active: v.active }), () => "✓ Saved. New prices apply to future renewals.");
    else
      run(
        () => createPlanAction(payload),
        () => {
          setV({ name: "", durationMonths: "1", pricePkr: "", active: true });
          router.refresh();
          return "✓ Plan added";
        },
      );
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div>
        <Label htmlFor={`${prefix}-name`}>Name</Label>
        <input id={`${prefix}-name`} value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Quarterly" className={inputClass} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor={`${prefix}-months`}>Length (months)</Label>
          <input
            id={`${prefix}-months`}
            type="number"
            inputMode="numeric"
            min={1}
            max={24}
            value={v.durationMonths}
            onChange={(e) => set("durationMonths", e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-price`}>Price (Rs)</Label>
          <input
            id={`${prefix}-price`}
            type="number"
            inputMode="numeric"
            min={0}
            value={v.pricePkr}
            onChange={(e) => set("pricePkr", e.target.value)}
            className={inputClass}
          />
        </div>
      </div>
      {id && (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} className="h-5 w-5 accent-teal-700" />
          <span>
            <span className="font-medium">Offered</span>
            <span className="block text-slate-500">Untick to stop selling this plan. Members already on it are not affected.</span>
          </span>
        </label>
      )}
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending || v.name.trim().length < 2 || v.pricePkr === ""} className="w-full">
        {pending && <Spinner />} {id ? "Save" : "Add plan"}
      </Button>
    </form>
  );
}
