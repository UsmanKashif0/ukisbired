"use client";
/**
 * The status buttons on a booking (Confirm / Arrived / Done / No-show / Cancel).
 * Only the buttons that make sense for the current status are shown.
 */
import { useState, useTransition } from "react";
import { cancelBookingAction, setStatusAction } from "@/app/dashboard/actions";
import type { BookingStatus } from "@/lib/booking/bookings";
import { Button, Spinner } from "./ui";

type Target = "booked" | "confirmed" | "arrived" | "completed" | "no_show";

interface Props {
  bookingId: string;
  status: BookingStatus;
  /** false while the appointment is more than 2 hours away. */
  canMarkVisit: boolean;
  compact?: boolean;
}

export function StatusActions({ bookingId, status, canMarkVisit, compact }: Props) {
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function act(key: string, fn: () => Promise<{ ok: boolean; error?: string }>) {
    setError(null);
    setBusy(key);
    startTransition(async () => {
      const result = await fn();
      if (!result.ok) setError(result.error ?? "Something went wrong");
      setBusy(null);
    });
  }

  const setStatus = (target: Target) => act(target, () => setStatusAction(bookingId, target));
  const cancel = () => {
    if (!window.confirm("Cancel this booking? The time slot will become free for others.")) return;
    act("cancel", () => cancelBookingAction(bookingId));
  };

  const buttons: { key: string; label: string; variant: "primary" | "secondary" | "danger" | "success"; onClick: () => void }[] = [];
  const add = (key: Target, label: string, variant: "primary" | "secondary" | "danger" | "success" = "secondary") =>
    buttons.push({ key, label, variant, onClick: () => setStatus(key) });

  switch (status) {
    case "booked":
      add("confirmed", "Confirm", "success");
      if (canMarkVisit) add("arrived", "Arrived", "primary");
      if (canMarkVisit) add("no_show", "No-show", "danger");
      break;
    case "confirmed":
      if (canMarkVisit) add("arrived", "Arrived", "primary");
      if (canMarkVisit) add("no_show", "No-show", "danger");
      break;
    case "arrived":
      add("completed", "Done", "success");
      if (!compact) add("confirmed", "Undo arrived");
      break;
    // "Undo" buttons appear only on the booking's own page, to keep lists tidy.
    case "completed":
      if (!compact) add("arrived", "Undo done");
      break;
    case "no_show":
      if (!compact) add("arrived", "Actually arrived");
      break;
  }
  const canCancel = status === "booked" || status === "confirmed";

  if (buttons.length === 0 && !canCancel) return null;

  return (
    <div className="mt-3">
      <div className="flex flex-wrap gap-2">
        {buttons.map((b) => (
          <Button
            key={b.key}
            variant={b.variant}
            disabled={pending}
            onClick={b.onClick}
            className={compact ? "flex-1 px-3" : ""}
          >
            {busy === b.key && <Spinner />}
            {b.label}
          </Button>
        ))}
        {canCancel && (
          <Button variant="danger" disabled={pending} onClick={cancel} className={compact ? "px-3" : ""}>
            {busy === "cancel" && <Spinner />}
            Cancel
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
