"use client";
import { useState } from "react";
import { ActionMessage, savedText, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { addTimeOffAction, deleteTimeOffAction } from "../actions";

export function AddTimeOffForm({ staff, today }: { staff: { id: string; name: string }[]; today: string }) {
  const [resourceId, setResourceId] = useState<string>("");
  const [startDate, setStartDate] = useState(today);
  const [endDate, setEndDate] = useState(today);
  const [allDay, setAllDay] = useState(true);
  const [startTime, setStartTime] = useState("13:00");
  const [endTime, setEndTime] = useState("17:00");
  const [reason, setReason] = useState("");
  const { pending, message, run } = useAction();

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () =>
            addTimeOffAction({
              resourceId: resourceId || null,
              startDate,
              endDate: allDay ? endDate : startDate === endDate ? startDate : endDate,
              allDay,
              startTime: allDay ? undefined : startTime,
              endTime: allDay ? undefined : endTime,
              reason,
            }),
          (data) => {
            setReason("");
            return savedText(data);
          },
        );
      }}
    >
      <div>
        <Label htmlFor="to-who">Who</Label>
        <select id="to-who" value={resourceId} onChange={(e) => setResourceId(e.target.value)} className={inputClass}>
          <option value="">Whole business closed (e.g. Eid, public holiday)</option>
          {staff.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
        <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="h-5 w-5 accent-teal-700" />
        Full days
      </label>
      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="to-start">{allDay ? "First day" : "Date"}</Label>
          <input
            id="to-start"
            type="date"
            min={today}
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              if (e.target.value > endDate) setEndDate(e.target.value);
            }}
            className={inputClass}
          />
        </div>
        {allDay ? (
          <div>
            <Label htmlFor="to-end">Last day</Label>
            <input id="to-end" type="date" min={startDate} value={endDate} onChange={(e) => setEndDate(e.target.value)} className={inputClass} />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2">
            <div>
              <Label htmlFor="to-from">From</Label>
              <input id="to-from" type="time" step={900} value={startTime} onChange={(e) => setStartTime(e.target.value)} className={inputClass} />
            </div>
            <div>
              <Label htmlFor="to-until">Until</Label>
              <input id="to-until" type="time" step={900} value={endTime} onChange={(e) => setEndTime(e.target.value)} className={inputClass} />
            </div>
          </div>
        )}
      </div>
      <div>
        <Label htmlFor="to-reason">Reason (optional, shown to staff only)</Label>
        <input id="to-reason" value={reason} maxLength={80} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Leave, Eid ul Fitr" className={inputClass} />
      </div>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending} className="w-full">
        {pending && <Spinner />} Add time off
      </Button>
    </form>
  );
}

export function DeleteTimeOffButton({ id }: { id: string }) {
  const { pending, message, run } = useAction();
  return (
    <div className="text-right">
      <Button
        variant="danger"
        disabled={pending}
        onClick={() => {
          if (window.confirm("Remove this time off?")) run(() => deleteTimeOffAction(id));
        }}
        className="px-3"
      >
        {pending && <Spinner />} Remove
      </Button>
      <ActionMessage message={message} />
    </div>
  );
}
