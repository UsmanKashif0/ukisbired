"use client";
/** Change a class's number of spots, or cancel the class. */
import { useState } from "react";
import { cancelClassAction, updateCapacityAction } from "@/app/dashboard/settings/actions";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";

export function ClassAdmin({ id, capacity, seatsTaken }: { id: string; capacity: number; seatsTaken: number }) {
  const [value, setValue] = useState(String(capacity));
  const save = useAction();
  const cancel = useAction();

  return (
    <div className="space-y-4">
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          save.run(() => updateCapacityAction(id, Number(value)), () => "✓ Spots updated.");
        }}
      >
        <div className="flex-1">
          <Label htmlFor="cap">Number of spots</Label>
          <input id="cap" type="number" inputMode="numeric" min={Math.max(1, seatsTaken)} max={500} value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
        </div>
        <Button type="submit" variant="secondary" disabled={save.pending}>
          {save.pending && <Spinner />} Save
        </Button>
      </form>
      <ActionMessage message={save.message} />

      <div>
        <Button
          variant="danger"
          className="w-full"
          disabled={cancel.pending}
          onClick={() => {
            const who = seatsTaken ? ` ${seatsTaken} booked member${seatsTaken === 1 ? "" : "s"} will be cancelled too.` : "";
            if (window.confirm(`Cancel this class?${who}`)) {
              cancel.run(
                () => cancelClassAction(id),
                (d) => (d.affectedBookings ? `Class cancelled. Please let the ${d.affectedBookings} member(s) know – they're listed below and under “Needs attention”.` : "Class cancelled."),
              );
            }
          }}
        >
          {cancel.pending && <Spinner />} Cancel this class
        </Button>
        <div className="mt-2">
          <ActionMessage message={cancel.message} />
        </div>
      </div>
    </div>
  );
}
