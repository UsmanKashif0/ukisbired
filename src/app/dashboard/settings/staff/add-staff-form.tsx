"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { createStaffAction } from "../actions";

export function AddStaffForm() {
  const router = useRouter();
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const { pending, message, run } = useAction();

  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        // After adding, go straight to their page to set services and hours.
        run(() => createStaffAction({ name, title }), (data) => router.push(`/dashboard/settings/staff/${data.id}?new=1`));
      }}
    >
      <div>
        <Label htmlFor="s-name">Name</Label>
        <input id="s-name" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Dr. Ayesha Khan" className={inputClass} />
      </div>
      <div>
        <Label htmlFor="s-title">Job title (optional)</Label>
        <input id="s-title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Dentist, Stylist, Trainer" className={inputClass} />
      </div>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending || name.trim().length < 2} className="w-full">
        {pending && <Spinner />} Add staff member
      </Button>
    </form>
  );
}
