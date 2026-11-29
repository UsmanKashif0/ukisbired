"use client";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { createClassesAction } from "../actions";

interface ClassService {
  id: string;
  name: string;
  defaultCapacity: number | null;
  resourceIds: string[];
}

export function AddClassesForm(props: { classes: ClassService[]; trainers: { id: string; name: string }[]; today: string }) {
  const [serviceId, setServiceId] = useState(props.classes[0]?.id ?? "");
  const service = props.classes.find((c) => c.id === serviceId);
  // Prefer trainers who are set up to teach this class.
  const trainers = [...props.trainers].sort(
    (a, b) => Number(service?.resourceIds.includes(b.id) ?? 0) - Number(service?.resourceIds.includes(a.id) ?? 0),
  );
  const [resourceId, setResourceId] = useState(trainers[0]?.id ?? "");
  const [date, setDate] = useState(props.today);
  const [startTime, setStartTime] = useState("07:00");
  const [capacity, setCapacity] = useState(String(service?.defaultCapacity ?? 20));
  const [repeatWeeks, setRepeatWeeks] = useState(8);
  const { pending, message, run } = useAction();

  if (props.classes.length === 0) {
    return <p className="text-sm text-slate-500">First add a service of type “Group class” in Settings › Services.</p>;
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => createClassesAction({ serviceId, resourceId, date, startTime, capacity: Number(capacity), repeatWeeks }),
          (data) => {
            const skipped = data.skipped.map((s) => `${s.date} (${s.reason})`).join(", ");
            return {
              tone: data.skipped.length ? "warning" : "success",
              text: `✓ Added ${data.created} class${data.created === 1 ? "" : "es"}.${skipped ? ` Skipped: ${skipped}.` : ""}`,
            };
          },
        );
      }}
    >
      <div>
        <Label htmlFor="c-class">Class</Label>
        <select
          id="c-class"
          value={serviceId}
          onChange={(e) => {
            setServiceId(e.target.value);
            const s = props.classes.find((c) => c.id === e.target.value);
            if (s?.defaultCapacity) setCapacity(String(s.defaultCapacity));
          }}
          className={inputClass}
        >
          {props.classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="c-trainer">Trainer</Label>
        <select id="c-trainer" value={resourceId} onChange={(e) => setResourceId(e.target.value)} className={inputClass}>
          {trainers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="c-date">First date</Label>
          <input id="c-date" type="date" min={props.today} value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} />
        </div>
        <div>
          <Label htmlFor="c-time">Start time</Label>
          <input id="c-time" type="time" step={900} value={startTime} onChange={(e) => setStartTime(e.target.value)} className={inputClass} />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="c-cap">Spots</Label>
          <input id="c-cap" type="number" inputMode="numeric" min={1} max={500} value={capacity} onChange={(e) => setCapacity(e.target.value)} className={inputClass} />
        </div>
        <div>
          <Label htmlFor="c-weeks">Repeat weekly for</Label>
          <select id="c-weeks" value={repeatWeeks} onChange={(e) => setRepeatWeeks(Number(e.target.value))} className={inputClass}>
            {[1, 2, 4, 6, 8, 12, 26].map((w) => (
              <option key={w} value={w}>
                {w === 1 ? "Just once" : `${w} weeks`}
              </option>
            ))}
          </select>
        </div>
      </div>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending || !serviceId || !resourceId} className="w-full">
        {pending && <Spinner />} Add classes
      </Button>
    </form>
  );
}
