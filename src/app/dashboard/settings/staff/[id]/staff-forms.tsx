"use client";
/** The three forms on a staff member's page: details, services, working hours. */
import { useState } from "react";
import { ActionMessage, savedText, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { setHoursAction, setStaffServicesAction, updateStaffAction } from "../../actions";

// ---------------------------------------------------------------------------
export function StaffDetailsForm(props: { id: string; name: string; title: string; active: boolean }) {
  const [name, setName] = useState(props.name);
  const [title, setTitle] = useState(props.title);
  const [active, setActive] = useState(props.active);
  const { pending, message, run } = useAction();

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => updateStaffAction(props.id, { name, title, active }), savedText);
      }}
    >
      <div>
        <Label htmlFor="sd-name">Name</Label>
        <input id="sd-name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </div>
      <div>
        <Label htmlFor="sd-title">Job title</Label>
        <input id="sd-title" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm">
        <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} className="h-5 w-5 accent-teal-700" />
        <span>
          <span className="font-medium">Active</span>
          <span className="block text-slate-500">Untick when someone leaves. Their past bookings stay in the history.</span>
        </span>
      </label>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Spinner />} Save details
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
export function StaffServicesForm(props: {
  id: string;
  services: { id: string; name: string; kind: "appointment" | "class"; durationMinutes: number }[];
  selected: string[];
}) {
  const [selected, setSelected] = useState<string[]>(props.selected);
  const { pending, message, run } = useAction();
  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  if (props.services.length === 0) {
    return <p className="text-sm text-slate-500">Add services first (Settings › Services), then choose them here.</p>;
  }
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(() => setStaffServicesAction(props.id, selected), savedText);
      }}
    >
      <div className="space-y-1">
        {props.services.map((s) => (
          <label key={s.id} className="flex min-h-11 items-center gap-3 text-sm">
            <input type="checkbox" checked={selected.includes(s.id)} onChange={() => toggle(s.id)} className="h-5 w-5 accent-teal-700" />
            <span>
              {s.name} <span className="text-slate-400">· {s.durationMinutes} min{s.kind === "class" ? " · class" : ""}</span>
            </span>
          </label>
        ))}
      </div>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Spinner />} Save services
      </Button>
    </form>
  );
}

// ---------------------------------------------------------------------------
type Range = { start: string; end: string };
const DAYS: [number, string][] = [
  [1, "Monday"],
  [2, "Tuesday"],
  [3, "Wednesday"],
  [4, "Thursday"],
  [5, "Friday"],
  [6, "Saturday"],
  [0, "Sunday"],
];

/** Weekly hours: each day is closed, or has one or more time ranges (split shifts). */
export function HoursEditor(props: { id: string; initial: { weekday: number; start: string; end: string }[] }) {
  const [week, setWeek] = useState<Record<number, Range[]>>(() => {
    const map: Record<number, Range[]> = { 0: [], 1: [], 2: [], 3: [], 4: [], 5: [], 6: [] };
    for (const r of props.initial) map[r.weekday].push({ start: r.start, end: r.end });
    return map;
  });
  const { pending, message, run } = useAction();

  const update = (day: number, ranges: Range[]) => setWeek((w) => ({ ...w, [day]: ranges }));
  const copyToAll = (day: number) =>
    setWeek((w) => Object.fromEntries(Object.keys(w).map((d) => [d, w[day].map((r) => ({ ...r }))])) as Record<number, Range[]>);

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        const ranges = Object.entries(week).flatMap(([d, list]) => list.map((r) => ({ weekday: Number(d), ...r })));
        run(() => setHoursAction(props.id, ranges), savedText);
      }}
    >
      <ul className="divide-y divide-slate-100">
        {DAYS.map(([day, label]) => {
          const ranges = week[day];
          return (
            <li key={day} className="py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="font-medium">{label}</span>
                <div className="flex gap-1">
                  {ranges.length > 0 && (
                    <button type="button" onClick={() => copyToAll(day)} className="min-h-11 px-2 text-xs text-slate-500 underline">
                      Copy to all days
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => update(day, ranges.length ? [] : [{ start: "10:00", end: "18:00" }])}
                    className={`min-h-11 rounded-lg px-3 text-sm font-medium ring-1 ${
                      ranges.length ? "bg-white text-slate-700 ring-slate-300" : "bg-teal-700 text-white ring-teal-700"
                    }`}
                  >
                    {ranges.length ? "Set closed" : "Closed – tap to open"}
                  </button>
                </div>
              </div>
              {ranges.map((r, i) => (
                <div key={i} className="mt-2 flex items-center gap-2">
                  <input
                    type="time"
                    step={900}
                    aria-label={`${label} from`}
                    value={r.start}
                    onChange={(e) => update(day, ranges.map((x, j) => (j === i ? { ...x, start: e.target.value } : x)))}
                    className={`${inputClass} w-auto flex-1`}
                  />
                  <span className="text-slate-400">to</span>
                  <input
                    type="time"
                    step={900}
                    aria-label={`${label} until`}
                    value={r.end === "24:00" ? "23:59" : r.end}
                    onChange={(e) => update(day, ranges.map((x, j) => (j === i ? { ...x, end: e.target.value } : x)))}
                    className={`${inputClass} w-auto flex-1`}
                  />
                  <button
                    type="button"
                    aria-label="Remove this time range"
                    onClick={() => update(day, ranges.filter((_, j) => j !== i))}
                    className="min-h-11 px-2 text-lg text-slate-400"
                  >
                    ×
                  </button>
                </div>
              ))}
              {ranges.length > 0 && ranges.length < 4 && (
                <button
                  type="button"
                  onClick={() => update(day, [...ranges, { start: ranges.at(-1)!.end, end: "21:00" }])}
                  className="mt-1 min-h-11 text-sm font-medium text-teal-700"
                >
                  + Add another time (e.g. after a break)
                </button>
              )}
            </li>
          );
        })}
      </ul>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Spinner />} Save working hours
      </Button>
    </form>
  );
}
