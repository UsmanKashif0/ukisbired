"use client";
/** Stop / allow messages for one customer (e.g. after they replied STOP on WhatsApp). */
import { setOptOutAction } from "@/app/dashboard/reminders/actions";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Spinner } from "@/components/ui";

export function OptOutButton({ customerId, optedOut }: { customerId: string; optedOut: boolean }) {
  const { pending, message, run } = useAction();
  return (
    <div className="mt-3 space-y-2">
      <Button
        variant={optedOut ? "secondary" : "danger"}
        disabled={pending}
        className="w-full"
        onClick={() => {
          const text = optedOut
            ? "Allow messages to this customer again?"
            : "Stop all messages to this customer? Use this if they replied STOP.";
          if (window.confirm(text)) run(() => setOptOutAction(customerId, !optedOut), () => (optedOut ? "✓ Messages allowed again." : "✓ Messages stopped."));
        }}
      >
        {pending && <Spinner />} {optedOut ? "Allow messages again" : "Stop messages (customer said STOP)"}
      </Button>
      <ActionMessage message={message} />
    </div>
  );
}
