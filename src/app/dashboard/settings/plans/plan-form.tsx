"use client";
/** Add or edit a membership plan: name, length, price before tax, and how many people it covers. */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { pkr } from "@/lib/format";
import { priceFor, taxLabel } from "@/lib/members/pricing";
import { createPlanAction, updatePlanAction } from "../actions";

interface Values {
  name: string;
  durationMonths: string;
  pricePkr: string;
  people: string;
  active: boolean;
}

const EMPTY: Values = { name: "", durationMonths: "1", pricePkr: "", people: "1", active: true };

export function PlanForm({ id, initial, taxRateBp }: { id?: string; initial?: Values; taxRateBp: number }) {
  const router = useRouter();
  const [v, setV] = useState<Values>(initial ?? EMPTY);
  const { pending, message, run } = useAction();
  const set = <K extends keyof Values>(k: K, value: Values[K]) => setV((x) => ({ ...x, [k]: value }));
  const prefix = id ? `pl-${id.slice(0, 8)}` : "pl-new";
  const price = Number(v.pricePkr);
  const withTax = v.pricePkr !== "" && Number.isInteger(price) && price >= 0 ? priceFor(price, null, taxRateBp) : null;

  function submit() {
    const payload = { name: v.name, durationMonths: Number(v.durationMonths), pricePkr: price, people: Number(v.people) };
    if (id) run(() => updatePlanAction(id, { ...payload, active: v.active }), () => "✓ Saved. The new price applies to future sales and renewals.");
    else
      run(
        () => createPlanAction(payload),
        () => {
          setV(EMPTY);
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
        <input id={`${prefix}-name`} value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Couple – Monthly" className={inputClass} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <Label htmlFor={`${prefix}-months`}>Months</Label>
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
          <Label htmlFor={`${prefix}-people`}>People</Label>
          <input
            id={`${prefix}-people`}
            type="number"
            inputMode="numeric"
            min={1}
            max={10}
            value={v.people}
            onChange={(e) => set("people", e.target.value)}
            className={inputClass}
          />
        </div>
        <div>
          <Label htmlFor={`${prefix}-price`}>Fee (Rs)</Label>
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
      <p className="text-xs text-slate-500">
        {Number(v.people) > 1 ? `One fee covers ${v.people} people (e.g. a couple). ` : ""}
        {withTax && taxRateBp > 0
          ? `Members pay ${pkr(withTax.totalPkr)} (fee + ${taxLabel(taxRateBp)} tax), before any discount.`
          : "Fee before tax and discounts."}
      </p>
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
