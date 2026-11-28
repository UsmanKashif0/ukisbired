"use client";
/** Small inline form to correct a customer's name. */
import { useState, useTransition } from "react";
import { renameCustomerAction } from "@/app/dashboard/actions";
import { Button, inputClass } from "@/components/ui";

export function RenameForm({ customerId, name }: { customerId: string; name: string }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(name);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (!editing) {
    return (
      <button type="button" onClick={() => setEditing(true)} className="min-h-11 text-sm font-medium text-teal-700 underline">
        Edit name
      </button>
    );
  }

  return (
    <form
      className="mt-2 flex gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const result = await renameCustomerAction(customerId, value);
          if (result.ok) setEditing(false);
          else setError(result.error);
        });
      }}
    >
      <input value={value} onChange={(e) => setValue(e.target.value)} aria-label="Customer name" className={inputClass} />
      <Button type="submit" disabled={pending}>
        Save
      </Button>
      {error && <p className="text-sm text-red-700">{error}</p>}
    </form>
  );
}
