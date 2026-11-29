"use client";
/** Add or edit a service. The kind (appointment/class) can only be chosen when adding. */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { createServiceAction, updateServiceAction } from "../actions";

interface Values {
  name: string;
  kind: "appointment" | "class";
  durationMinutes: number;
  pricePkr: string;
  defaultCapacity: string;
  bookableOnline: boolean;
  active: boolean;
}

export function ServiceForm({ id, initial }: { id?: string; initial?: Values }) {
  const router = useRouter();
  const [v, setV] = useState<Values>(
    initial ?? { name: "", kind: "appointment", durationMinutes: 30, pricePkr: "", defaultCapacity: "20", bookableOnline: true, active: true },
  );
  const { pending, message, run } = useAction();
  const set = <K extends keyof Values>(k: K, value: Values[K]) => setV((x) => ({ ...x, [k]: value }));

  function submit() {
    const payload = {
      name: v.name,
      durationMinutes: Number(v.durationMinutes),
      pricePkr: v.pricePkr === "" ? null : Number(v.pricePkr),
      defaultCapacity: v.kind === "class" ? Number(v.defaultCapacity) : null,
      bookableOnline: v.bookableOnline,
      active: v.active,
    };
    if (id) run(() => updateServiceAction(id, payload), () => "✓ Saved. Changes apply to new bookings.");
    else
      run(
        () => createServiceAction({ ...payload, kind: v.kind }),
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
      {!id && (
        <div className="flex gap-2">
          {(["appointment", "class"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={v.kind === k}
              onClick={() => setV((x) => ({ ...x, kind: k, bookableOnline: k === "appointment" }))}
              className={`min-h-11 flex-1 rounded-lg px-2 text-sm font-medium ring-1 ${
                v.kind === k ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300"
              }`}
            >
              {k === "appointment" ? "One customer at a time" : "Group class"}
            </button>
          ))}
        </div>
      )}
      <div>
        <Label htmlFor="sv-name">Name</Label>
        <input id="sv-name" value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="e.g. Haircut" className={inputClass} />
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
      {v.kind === "class" && (
        <div>
          <Label htmlFor="sv-capacity">Class size (spots)</Label>
          <input
            id="sv-capacity"
            type="number"
            inputMode="numeric"
            min={1}
            max={500}
            value={v.defaultCapacity}
            onChange={(e) => set("defaultCapacity", e.target.value)}
            className={inputClass}
          />
          <p className="mt-1 text-xs text-slate-500">Used for new class sessions. Each session can be changed later.</p>
        </div>
      )}
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" checked={v.bookableOnline} onChange={(e) => set("bookableOnline", e.target.checked)} className="h-5 w-5 accent-teal-700" />
        <span>
          <span className="font-medium">Customers can book this online</span>
          <span className="block text-slate-500">Untick for phone-only services.</span>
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
        {pending && <Spinner />} {id ? "Save" : "Add service"}
      </Button>
    </form>
  );
}
