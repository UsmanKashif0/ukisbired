"use client";
/** Add an employee login; switch one off/on; set a new password. */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { addEmployeeAction, resetEmployeePasswordAction, setEmployeeActiveAction } from "./actions";

export function AddEmployeeForm() {
  const router = useRouter();
  const [v, setV] = useState({ name: "", email: "", password: "" });
  const { pending, message, run } = useAction();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        run(
          () => addEmployeeAction(v),
          () => {
            const done = `✓ Login created. Tell ${v.name.trim()} to sign in with ${v.email.trim().toLowerCase()} and the password you chose.`;
            setV({ name: "", email: "", password: "" });
            router.refresh();
            return done;
          },
        );
      }}
    >
      <div>
        <Label htmlFor="em-name">Name</Label>
        <input id="em-name" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="e.g. Ahmed (front desk)" className={inputClass} />
      </div>
      <div>
        <Label htmlFor="em-email">Login email</Label>
        <input
          id="em-email"
          type="email"
          autoComplete="off"
          value={v.email}
          onChange={(e) => setV({ ...v, email: e.target.value })}
          placeholder="ahmed@gmail.com"
          className={inputClass}
        />
      </div>
      <div>
        <Label htmlFor="em-password">Password (at least 8 characters)</Label>
        <input
          id="em-password"
          type="text"
          autoComplete="new-password"
          value={v.password}
          onChange={(e) => setV({ ...v, password: e.target.value })}
          className={inputClass}
        />
        <p className="mt-1 text-xs text-slate-500">Shown here so you can tell them. You can set a new one any time.</p>
      </div>
      <ActionMessage message={message} />
      <Button type="submit" disabled={pending || v.name.trim().length < 2 || !v.email.includes("@") || v.password.length < 8} className="w-full">
        {pending && <Spinner />} Create login
      </Button>
    </form>
  );
}

export function EmployeeRow({ employee: e }: { employee: { id: string; name: string; email: string; active: boolean; lastSeen: string } }) {
  const router = useRouter();
  const [mode, setMode] = useState<"idle" | "password" | "off">("idle");
  const [password, setPassword] = useState("");
  const { pending, message, run } = useAction();

  return (
    <li className={`px-4 py-3 ${e.active ? "" : "bg-slate-50"}`}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className={`font-medium ${e.active ? "" : "text-slate-500"}`}>
            {e.name}
            {!e.active && <span className="ml-1 rounded-full bg-slate-200 px-2 py-0.5 text-xs text-slate-600">Switched off</span>}
          </div>
          <div className="truncate text-sm text-slate-500">
            {e.email} · {e.lastSeen}
          </div>
        </div>
      </div>

      {mode === "idle" && (
        <div className="mt-2 flex flex-wrap gap-x-4 text-sm">
          {e.active ? (
            <>
              <button type="button" onClick={() => setMode("password")} className="min-h-11 text-teal-700 underline">
                Set new password
              </button>
              <button type="button" onClick={() => setMode("off")} className="min-h-11 text-red-700 underline">
                Switch off login
              </button>
            </>
          ) : (
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => setEmployeeActiveAction(e.id, true), () => router.refresh())}
              className="min-h-11 text-teal-700 underline"
            >
              {pending ? <Spinner /> : "Switch login back on"}
            </button>
          )}
        </div>
      )}

      {mode === "password" && (
        <div className="mt-2 space-y-2">
          <input
            aria-label={`New password for ${e.name}`}
            type="text"
            autoComplete="new-password"
            value={password}
            onChange={(ev) => setPassword(ev.target.value)}
            placeholder="New password (8+ characters)"
            className={inputClass}
          />
          <div className="flex gap-2">
            <Button
              disabled={pending || password.length < 8}
              onClick={() =>
                run(
                  () => resetEmployeePasswordAction(e.id, password),
                  () => {
                    setMode("idle");
                    setPassword("");
                    return `✓ New password set. ${e.name} has been signed out and must use the new one.`;
                  },
                )
              }
              className="flex-1"
            >
              {pending && <Spinner />} Save password
            </Button>
            <Button variant="ghost" onClick={() => setMode("idle")}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {mode === "off" && (
        <div className="mt-2 space-y-2 rounded-lg bg-red-50 p-3 ring-1 ring-red-200">
          <p className="text-sm text-red-900">
            {e.name} will be signed out straight away and won&apos;t be able to log in. Their past work stays on record. You can switch it back on later.
          </p>
          <div className="flex gap-2">
            <Button
              variant="danger"
              disabled={pending}
              onClick={() =>
                run(
                  () => setEmployeeActiveAction(e.id, false),
                  () => {
                    setMode("idle");
                    router.refresh();
                  },
                )
              }
              className="flex-1"
            >
              {pending && <Spinner />} Switch off
            </Button>
            <Button variant="ghost" onClick={() => setMode("idle")}>
              Keep
            </Button>
          </div>
        </div>
      )}
      <div className="mt-2">
        <ActionMessage message={message} />
      </div>
    </li>
  );
}
