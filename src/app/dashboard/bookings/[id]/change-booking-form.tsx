"use client";
/** "Change time or service" on the booking page. Saving moves the booking atomically. */
import { useState, useTransition } from "react";
import { getSlotsAction, rescheduleAction } from "@/app/dashboard/actions";
import { BookingPicker, type PickerSelection, type SlotOption } from "@/components/booking-picker";
import { Alert, Button, Spinner } from "@/components/ui";
import type { Catalog } from "@/lib/dashboard/queries";
import type { LocalDate } from "@/lib/time";

export function ChangeBookingForm(props: {
  bookingId: string;
  catalog: Catalog;
  allowMultipleServices: boolean;
  today: LocalDate;
  currentDate: LocalDate;
  serviceIds: string[];
  staffId: string | null;
  initialSlots: SlotOption[];
}) {
  const [open, setOpen] = useState(false);
  const [selection, setSelection] = useState<PickerSelection | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [saving, startSaving] = useTransition();

  if (!open) {
    return (
      <div className="space-y-2">
        {done && <Alert tone="success">✓ Booking moved.</Alert>}
        <Button variant="secondary" className="w-full" onClick={() => setOpen(true)}>
          Change time or service
        </Button>
      </div>
    );
  }

  function save() {
    if (!selection) return;
    setError(null);
    startSaving(async () => {
      const result = await rescheduleAction({
        bookingId: props.bookingId,
        startsAt: selection.startsAt,
        items: selection.items,
      });
      if (!result.ok) return setError(result.error);
      setDone(true);
      setOpen(false);
      setSelection(null);
    });
  }

  return (
    <div className="space-y-4 rounded-xl bg-white p-4 ring-1 ring-teal-300">
      <div className="flex items-center justify-between">
        <h2 className="font-semibold">Change booking</h2>
        <button type="button" onClick={() => setOpen(false)} className="min-h-11 px-2 text-sm text-slate-500">
          Close
        </button>
      </div>
      <BookingPicker
        fetchSlots={getSlotsAction}
        catalog={props.catalog}
        allowMultipleServices={props.allowMultipleServices}
        today={props.today}
        initialDate={props.currentDate}
        initialServiceIds={props.serviceIds}
        initialStaffId={props.staffId}
        initialSlots={props.initialSlots}
        ignoreBookingId={props.bookingId}
        onChange={setSelection}
      />
      {error && <Alert>{error}</Alert>}
      <Button className="w-full" disabled={!selection || saving} onClick={save}>
        {saving && <Spinner />}
        {selection ? `Move to ${selection.label}` : "Choose a new time"}
      </Button>
    </div>
  );
}
