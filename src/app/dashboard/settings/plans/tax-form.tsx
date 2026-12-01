"use client";
/** The gym's tax rate on memberships (16% to start). */
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { setTaxRateAction } from "../actions";

export function TaxForm({ taxRateBp }: { taxRateBp: number }) {
  const [value, setValue] = useState(String(taxRateBp / 100));
  const { pending, message, run } = useAction();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setTaxRateAction(value), () => "✓ Saved. The new rate applies to future sales; past receipts keep their tax.");
      }}
    >
      <div className="flex items-end gap-2">
        <div className="flex-1">
          <Label htmlFor="tax-rate">Tax on memberships (%)</Label>
          <input
            id="tax-rate"
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="0.01"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={inputClass}
          />
        </div>
        <Button type="submit" disabled={pending || value === ""} className="shrink-0">
          {pending && <Spinner />} Save
        </Button>
      </div>
      <p className="text-xs text-slate-500">Added on top of the fee, after any discount. Set 0 for no tax.</p>
      <ActionMessage message={message} />
    </form>
  );
}
