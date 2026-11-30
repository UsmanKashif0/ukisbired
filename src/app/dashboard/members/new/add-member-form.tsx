"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { addMemberAction } from "../actions";

export function AddMemberForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const { pending, message, run } = useAction();

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => addMemberAction({ name, phone }),
          (data) => {
            router.push(`/dashboard/members/${data.id}/pay`);
          },
        );
      }}
    >
      <div>
        <Label htmlFor="am-name">Name</Label>
        <input id="am-name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" className={inputClass} />
      </div>
      <div>
        <Label htmlFor="am-phone">Mobile number</Label>
        <input
          id="am-phone"
          type="tel"
          inputMode="tel"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
          placeholder="0300 1234567"
          autoComplete="off"
          className={inputClass}
        />
      </div>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending || name.trim().length < 2 || phone.trim().length < 10} className="w-full">
        {pending && <Spinner />} Next: payment
      </Button>
    </form>
  );
}
