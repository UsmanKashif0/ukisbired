"use client";
/** Owner-only privacy action: erase this customer's personal data. */
import { useState } from "react";
import { deleteCustomerAction } from "@/app/dashboard/reminders/actions";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Spinner, inputClass } from "@/components/ui";

export function DeleteCustomerButton({ customerId, upcoming }: { customerId: string; upcoming: number }) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const { pending, message, run } = useAction();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="min-h-11 text-sm text-red-700 underline">
        Delete this customer&apos;s data
      </button>
    );
  }

  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-4 ring-1 ring-red-200">
      <p className="text-sm text-red-900">
        This permanently erases their name, phone number and message texts.
        {upcoming > 0 && ` Their ${upcoming} upcoming booking${upcoming === 1 ? " will be" : "s will be"} cancelled.`} Past bookings stay as
        anonymous numbers in your reports. This can&apos;t be undone.
      </p>
      <label className="block text-sm text-red-900">
        Type <strong>DELETE</strong> to confirm
        <input value={typed} onChange={(e) => setTyped(e.target.value)} className={`${inputClass} mt-1`} autoComplete="off" />
      </label>
      <ActionMessage message={message} />
      <div className="flex gap-2">
        <Button
          variant="danger"
          disabled={pending || typed.trim().toUpperCase() !== "DELETE"}
          onClick={() => run(() => deleteCustomerAction(customerId), () => "✓ Customer data deleted.")}
          className="flex-1"
        >
          {pending && <Spinner />} Delete permanently
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Keep
        </Button>
      </div>
    </div>
  );
}
