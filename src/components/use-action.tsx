"use client";
/**
 * useAction(): calls a server action and keeps track of "saving…",
 * the error message, and a success message. Used by all settings forms.
 */
import { useState, useTransition } from "react";
import { Alert } from "./ui";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };
type Message = { tone: "success" | "error" | "warning"; text: string };

export function useAction() {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<Message | null>(null);

  /** `onOk` returns the success text to show (or nothing). */
  function run<T>(call: () => Promise<Result<T>>, onOk?: (data: T) => string | Message | void) {
    setMessage(null);
    startTransition(async () => {
      const result = await call();
      if (!result.ok) return setMessage({ tone: "error", text: result.error });
      const msg = onOk?.(result.data);
      if (msg) setMessage(typeof msg === "string" ? { tone: "success", text: msg } : msg);
    });
  }

  return { pending, message, setMessage, run };
}

export function ActionMessage({ message }: { message: Message | null }) {
  if (!message) return null;
  return <Alert tone={message.tone}>{message.text}</Alert>;
}

/** "Saved." plus a warning if upcoming bookings are now affected. */
export function savedText(result: { flagged?: number } | null | undefined): Message {
  const n = result?.flagged ?? 0;
  if (n === 0) return { tone: "success", text: "✓ Saved." };
  return {
    tone: "warning",
    text: `Saved. ${n} upcoming booking${n === 1 ? " is" : "s are"} affected – see “Needs attention” on the Today screen.`,
  };
}
