"use client";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { saveBusinessAction } from "../actions";

const NOTICE_OPTIONS = [
  [0, "No minimum"],
  [30, "30 minutes"],
  [60, "1 hour"],
  [120, "2 hours"],
  [240, "4 hours"],
  [720, "12 hours"],
  [1440, "1 day"],
  [2880, "2 days"],
] as const;

export function BusinessForm(props: {
  name: string;
  phone: string;
  address: string;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  slotStepMinutes: number;
}) {
  const [form, setForm] = useState(props);
  const { pending, message, run } = useAction();
  const set = <K extends keyof typeof form>(key: K, value: (typeof form)[K]) => setForm((f) => ({ ...f, [key]: value }));
  const noticeOptions = NOTICE_OPTIONS.some(([v]) => v === form.minNoticeMinutes)
    ? NOTICE_OPTIONS
    : [...NOTICE_OPTIONS, [form.minNoticeMinutes, `${form.minNoticeMinutes} minutes`] as const];

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => saveBusinessAction(form), () => "✓ Saved.");
      }}
    >
      <div>
        <Label htmlFor="b-name">Business name</Label>
        <input id="b-name" value={form.name} onChange={(e) => set("name", e.target.value)} className={inputClass} />
      </div>
      <div>
        <Label htmlFor="b-phone">Phone (shown to customers)</Label>
        <input id="b-phone" type="tel" value={form.phone} onChange={(e) => set("phone", e.target.value)} className={inputClass} />
      </div>
      <div>
        <Label htmlFor="b-address">Address</Label>
        <input id="b-address" value={form.address} onChange={(e) => set("address", e.target.value)} className={inputClass} />
      </div>

      <h2 className="pt-2 font-semibold">Online booking rules</h2>
      <div>
        <Label htmlFor="b-notice">Customers must book at least</Label>
        <select id="b-notice" value={form.minNoticeMinutes} onChange={(e) => set("minNoticeMinutes", Number(e.target.value))} className={inputClass}>
          {noticeOptions.map(([v, label]) => (
            <option key={v} value={v}>
              {label} ahead
            </option>
          ))}
        </select>
        <p className="mt-1 text-xs text-slate-500">Staff can still add phone and walk-in bookings at any time.</p>
      </div>
      <div>
        <Label htmlFor="b-days">Customers can book up to (days ahead)</Label>
        <input
          id="b-days"
          type="number"
          inputMode="numeric"
          min={1}
          max={365}
          value={form.maxAdvanceDays}
          onChange={(e) => set("maxAdvanceDays", Number(e.target.value))}
          className={inputClass}
        />
      </div>
      <div>
        <Label htmlFor="b-step">Offer start times every</Label>
        <select id="b-step" value={form.slotStepMinutes} onChange={(e) => set("slotStepMinutes", Number(e.target.value))} className={inputClass}>
          {[5, 10, 15, 20, 30, 60].map((m) => (
            <option key={m} value={m}>
              {m} minutes {m === 15 ? "(e.g. 10:00, 10:15, 10:30)" : ""}
            </option>
          ))}
        </select>
      </div>

      <ActionMessage message={message} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Spinner />} Save
      </Button>
    </form>
  );
}
