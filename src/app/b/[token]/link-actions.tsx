"use client";
/** The customer's buttons: Confirm · Reschedule · Cancel · Stop messages. */
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { BookingPicker, type PickerSelection } from "@/components/booking-picker";
import { Alert, Button, Spinner } from "@/components/ui";
import type { LocalDate } from "@/lib/time";
import { linkCancelAction, linkConfirmAction, linkRescheduleAction, linkSlotsAction, linkStopMessagesAction } from "./actions";

type Catalog = {
  services: { id: string; name: string; kind: "appointment" | "class"; durationMinutes: number; pricePkr: number | null; defaultCapacity: number | null; bookableOnline: boolean; resourceIds: string[] }[];
  resources: { id: string; name: string; title: string | null }[];
};

interface Props {
  token: string;
  canConfirm: boolean;
  canCancel: boolean;
  canReschedule: boolean;
  optedOut: boolean;
  businessPhone: string | null;
  catalog: Catalog;
  serviceIds: string[];
  staffId: string | null;
  today: LocalDate;
  maxDate: LocalDate;
  initialDate: LocalDate;
  allowMultipleServices: boolean;
}

export function LinkActions(props: Props) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [rescheduling, setRescheduling] = useState(false);
  const [selection, setSelection] = useState<PickerSelection | null>(null);

  function act(key: string, call: () => Promise<{ ok: boolean; error?: string }>, success: string) {
    setMessage(null);
    setBusy(key);
    start(async () => {
      const result = await call();
      setBusy(null);
      if (!result.ok) return setMessage({ tone: "error", text: result.error ?? "Something went wrong" });
      setMessage({ tone: "success", text: success });
      setRescheduling(false);
      setSelection(null);
      router.refresh(); // show the updated booking
    });
  }

  return (
    <div className="space-y-3">
      {message && <Alert tone={message.tone}>{message.text}</Alert>}

      {props.canConfirm && (
        <Button variant="success" className="w-full text-base" disabled={pending} onClick={() => act("confirm", () => linkConfirmAction(props.token), "✓ Thank you – your booking is confirmed. See you then!")}>
          {busy === "confirm" && <Spinner />} ✓ Yes, I&apos;ll be there
        </Button>
      )}

      {props.canReschedule && !rescheduling && (
        <Button variant="secondary" className="w-full text-base" disabled={pending} onClick={() => setRescheduling(true)}>
          Change the time
        </Button>
      )}

      {rescheduling && (
        <div className="space-y-4 rounded-xl bg-white p-4 shadow-sm ring-1 ring-teal-300">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Choose a new time</h2>
            <button type="button" onClick={() => setRescheduling(false)} className="min-h-11 px-2 text-sm text-slate-500">
              Close
            </button>
          </div>
          <BookingPicker
            fetchSlots={(input) => linkSlotsAction(props.token, input)}
            catalog={props.catalog}
            allowMultipleServices={props.allowMultipleServices}
            lockServices
            today={props.today}
            maxDate={props.maxDate}
            initialDate={props.initialDate}
            initialServiceIds={props.serviceIds}
            initialStaffId={props.staffId}
            onChange={setSelection}
          />
          {!selection && <p className="text-sm text-slate-500">Pick a day to see the free times.</p>}
          <Button
            className="w-full text-base"
            disabled={pending || !selection}
            onClick={() =>
              selection &&
              act(
                "reschedule",
                () => linkRescheduleAction(props.token, { items: selection.items, startsAt: selection.startsAt }),
                `✓ Done – your booking is moved to ${selection.label}.`,
              )
            }
          >
            {busy === "reschedule" && <Spinner />} {selection ? `Move my booking to ${selection.label}` : "Choose a new time"}
          </Button>
        </div>
      )}

      {props.canCancel && (
        <Button
          variant="danger"
          className="w-full text-base"
          disabled={pending}
          onClick={() => {
            if (window.confirm("Cancel your booking? The time will be given to someone else.")) {
              act("cancel", () => linkCancelAction(props.token), "Your booking is cancelled. Thank you for letting us know.");
            }
          }}
        >
          {busy === "cancel" && <Spinner />} Cancel my booking
        </Button>
      )}

      <div className="pt-4 text-center text-sm text-slate-500">
        {props.optedOut ? (
          <p>You won&apos;t receive any more messages from us.</p>
        ) : (
          <button
            type="button"
            disabled={pending}
            className="min-h-11 underline"
            onClick={() => {
              if (window.confirm("Stop all messages from us, including reminders?")) {
                act("stop", () => linkStopMessagesAction(props.token), "Done – we won't send you any more messages.");
              }
            }}
          >
            {busy === "stop" ? "Stopping…" : "Stop messages from us"}
          </button>
        )}
        {props.businessPhone && (
          <p className="mt-2">
            Questions? Call{" "}
            <a href={`tel:${props.businessPhone}`} className="font-medium text-teal-700 underline">
              {props.businessPhone}
            </a>
          </p>
        )}
      </div>
    </div>
  );
}
