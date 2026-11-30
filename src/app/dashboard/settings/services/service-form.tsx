"use client";
/** Add or edit a personal training session type (name, length, price, online or not). */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { createServiceAction, updateServiceAction } from "../actions";

interface Values {
  name: string;
  durationMinutes: number;
  pricePkr: string;
  bookableOnline: boolean;
  active: boolean;
}

export function ServiceForm({ id, initial }: { id?: string; initial?: Values }) {
  const router = useRouter();
  const [v, setV] = useState<Values>(initial ?? { name: "", durationMinutes: 60, pricePkr: "", bookableOnline: true, active: true });
  const { pending, message, run } = useAction();
  const set = <K extends keyof Values>(k: K, value: Values[K]) => setV((x) => ({ ...x, [k]: value }));

  function submit() {
    const payload = {
      name: v.name,
      durationMinutes: Number(v.durationMinutes),
      pricePkr: v.pricePkr === "" ? null : Number(v.pricePkr),
      bookableOnline: v.bookableOnline,
      active: v.active,
    };
    if (id) run(() => updateServiceAction(id, payload), () => "✓ Saved. Changes apply to new bookings.");
    else
      run(
        () => createServiceAction(payload),
        () => {
          router.push("/dashboard/settings/services?added=1");
        },
      );
  }

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div>
        <Label htmlFor="sv-name">Name</Label>
        <input id="sv-name" value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Personal Training" className={inputClass} />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="sv-duration">Length (minutes)</Label>
          <input
            id="sv-duration"
            type="number"
            inputMode="numeric"
            min={5}
            max={480}
            step={5}
            value={v.durationMinutes}
            onChange={(e) => set("durationMinutes", Number(e.target.value))}
            className={inputClass}
          />
        </div>
        <div>
          <Label htmlFor="sv-price">Price (Rs, optional)</Label>
          <input id="sv-price" type="number" inputMode="numeric" min={0} value={v.pricePkr} onChange={(e) => set("pricePkr", e.target.value)} className={inputClass} />
        </div>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" checked={v.bookableOnline} onChange={(e) => set("bookableOnline", e.target.checked)} className="h-5 w-5 accent-teal-700" />
        <span>
          <span className="font-medium">Members can book this online</span>
          <span className="block text-slate-500">Untick if only staff should book it.</span>
        </span>
      </label>
      {id && (
        <label className="flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} className="h-5 w-5 accent-teal-700" />
          <span>
            <span className="font-medium">Active</span>
            <span className="block text-slate-500">Untick to stop new bookings. Existing bookings are kept.</span>
          </span>
        </label>
      )}
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending || v.name.trim().length < 2} className="w-full">
        {pending && <Spinner />} {id ? "Save" : "Add"}
      </Button>
    </form>
  );
}
