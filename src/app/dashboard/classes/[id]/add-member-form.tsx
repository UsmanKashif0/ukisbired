"use client";
/** Add a member to a class (phone + name). Refuses automatically when the class is full. */
import { useState, useTransition } from "react";
import { bookClassSeatAction, lookupCustomerAction } from "@/app/dashboard/actions";
import { Alert, Button, Label, Spinner, inputClass } from "@/components/ui";
import { normalizePkPhone } from "@/lib/phone";

export function AddMemberForm({ classSessionId }: { classSessionId: string }) {
  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ tone: "success" | "error"; text: string } | null>(null);
  const [pending, start] = useTransition();

  function onPhone(value: string) {
    setPhone(value);
    if (!normalizePkPhone(value).ok) return;
    start(async () => {
      const result = await lookupCustomerAction(value);
      if (result.ok && result.data) setName((n) => n || result.data!.name);
    });
  }

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setMessage(null);
        start(async () => {
          const result = await bookClassSeatAction({ classSessionId, name, phone, source: "phone" });
          if (!result.ok) return setMessage({ tone: "error", text: result.error });
          setMessage({ tone: "success", text: `✓ ${name} added. ${result.data.seatsLeft} spot${result.data.seatsLeft === 1 ? "" : "s"} left.` });
          setPhone("");
          setName("");
        });
      }}
    >
      <div>
        <Label htmlFor="member-phone">Phone</Label>
        <input id="member-phone" type="tel" inputMode="tel" placeholder="0300-1234567" value={phone} onChange={(e) => onPhone(e.target.value)} className={inputClass} />
      </div>
      <div>
        <Label htmlFor="member-name">Name</Label>
        <input id="member-name" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} />
      </div>
      {message && <Alert tone={message.tone}>{message.text}</Alert>}
      <Button type="submit" disabled={pending || !phone || !name} className="w-full">
        {pending && <Spinner />}
        Add to class
      </Button>
    </form>
  );
}
