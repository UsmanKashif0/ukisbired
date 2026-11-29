"use client";
/** The business's public booking link with Copy / WhatsApp / Open buttons. */
import { useState } from "react";
import { buttonClass } from "./ui";

export function ShareLink({ url, businessName }: { url: string; businessName: string }) {
  const [copied, setCopied] = useState(false);
  const shareText = `Book your appointment at ${businessName} online: ${url}`;

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      window.prompt("Copy this link:", url);
    }
  }

  return (
    <div>
      <p className="rounded-lg bg-slate-100 px-3 py-2 font-mono text-sm break-all text-slate-800">{url}</p>
      <div className="mt-2 grid grid-cols-3 gap-2">
        <button type="button" onClick={copy} className={buttonClass("secondary", "px-2")}>
          {copied ? "✓ Copied" : "Copy"}
        </button>
        <a href={`https://wa.me/?text=${encodeURIComponent(shareText)}`} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "px-2")}>
          WhatsApp
        </a>
        <a href={url} target="_blank" rel="noopener noreferrer" className={buttonClass("secondary", "px-2")}>
          Open
        </a>
      </div>
      <p className="mt-2 text-xs text-slate-500">Put this link in your Instagram bio, WhatsApp status and Google profile.</p>
    </div>
  );
}
