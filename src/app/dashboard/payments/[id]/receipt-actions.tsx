"use client";
/** Receipt buttons: print, and void (for a payment entered by mistake). */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { voidPaymentAction } from "@/app/dashboard/members/actions";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Spinner } from "@/components/ui";

export function PrintButton() {
  return (
    <Button variant="secondary" onClick={() => window.print()} className="w-full">
      🖨 Print receipt
    </Button>
  );
}

export function VoidPaymentButton({ paymentId }: { paymentId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { pending, message, run } = useAction();

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className="min-h-11 text-sm text-red-700 underline">
        Entered by mistake? Void this payment
      </button>
    );
  }
  return (
    <div className="space-y-3 rounded-xl bg-red-50 p-4 ring-1 ring-red-200">
      <p className="text-sm text-red-900">
        The receipt stays on record marked <strong>VOID</strong> and the amount no longer counts as paid. This can&apos;t be undone – record
        the payment again if needed.
      </p>
      <ActionMessage message={message} />
      <div className="flex gap-2">
        <Button
          variant="danger"
          disabled={pending}
          onClick={() =>
            run(
              () => voidPaymentAction(paymentId),
              () => {
                setOpen(false);
                router.refresh();
              },
            )
          }
          className="flex-1"
        >
          {pending && <Spinner />} Void payment
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Keep
        </Button>
      </div>
    </div>
  );
}
