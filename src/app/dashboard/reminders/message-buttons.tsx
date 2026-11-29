"use client";
/**
 * "Send on WhatsApp" + "Skip" for one message.
 * We open a blank tab FIRST (inside the tap, so phones don't block it as a
 * pop-up), then point it at WhatsApp once the server has prepared the text.
 */
import { useState, useTransition } from "react";
import { Button, Spinner } from "@/components/ui";
import { sendViaWhatsAppAction, skipMessageAction } from "./actions";

export function MessageButtons({ messageId }: { messageId: string }) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<"send" | "skip" | null>(null);
  const [error, setError] = useState<string | null>(null);

  function send() {
    setError(null);
    setBusy("send");
    const tab = window.open("about:blank", "_blank");
    start(async () => {
      const result = await sendViaWhatsAppAction(messageId);
      setBusy(null);
      if (!result.ok) {
        tab?.close();
        setError(result.error);
        return;
      }
      if (tab) tab.location.href = result.data.url;
      else window.location.href = result.data.url; // pop-up blocked: open in this tab
    });
  }

  function skip() {
    if (!window.confirm("Skip this message? It won't be sent.")) return;
    setError(null);
    setBusy("skip");
    start(async () => {
      const result = await skipMessageAction(messageId);
      setBusy(null);
      if (!result.ok) setError(result.error);
    });
  }

  return (
    <div className="mt-3">
      <div className="flex gap-2">
        <Button variant="success" onClick={send} disabled={pending} className="flex-1">
          {busy === "send" ? <Spinner /> : <span aria-hidden>💬</span>} Send on WhatsApp
        </Button>
        <Button variant="ghost" onClick={skip} disabled={pending} className="px-3">
          {busy === "skip" && <Spinner />} Skip
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}
