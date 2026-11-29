"use client";
import { dismissAttentionAction } from "@/app/dashboard/settings/actions";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Spinner } from "@/components/ui";

/** "Customer told" – removes the reminder for a cancelled booking. */
export function DismissButton({ bookingId }: { bookingId: string }) {
  const { pending, message, run } = useAction();
  return (
    <>
      <Button variant="secondary" disabled={pending} onClick={() => run(() => dismissAttentionAction(bookingId))} className="px-3">
        {pending && <Spinner />} ✓ Customer told
      </Button>
      <ActionMessage message={message} />
    </>
  );
}
