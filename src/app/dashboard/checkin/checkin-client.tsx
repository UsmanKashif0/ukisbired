"use client";
/** Check-in buttons, the big result banner, and Undo. */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Alert, Spinner, buttonClass } from "@/components/ui";
import { phoneDisplay } from "@/lib/format";
import { WARNING_TONE, type Warning } from "@/lib/members/checkins-shared";
import { checkInAction, undoCheckInAction, type CheckInOutcome } from "../members/actions";
import { warningText } from "./warning-text";

export interface ResultRow {
  id: string;
  name: string;
  phone: string | null;
  warning: Warning;
  warningText: string | null;
  planName: string | null;
  checkedInAt: string | null;
}

const toneClass = { red: "text-red-700", amber: "text-amber-800" };

export function CheckInResults({ results }: { results: ResultRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<CheckInOutcome | null>(null);
  const [error, setError] = useState<string | null>(null);

  function tap(id: string) {
    setBusyId(id);
    setError(null);
    startTransition(async () => {
      const r = await checkInAction(id);
      setBusyId(null);
      if (!r.ok) return setError(r.error);
      setOutcome(r.data);
      router.refresh();
    });
  }

  return (
    <div className="space-y-3">
      {outcome && <OutcomeBanner outcome={outcome} />}
      {error && <Alert>{error}</Alert>}
      <ul className="divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">
        {results.map((r) => (
          <li key={r.id} className="flex items-center gap-3 px-4 py-3">
            <Link href={`/dashboard/customers/${r.id}`} className="min-w-0 flex-1">
              <div className="truncate font-medium">{r.name}</div>
              <div className="truncate text-sm text-slate-500">
                {phoneDisplay(r.phone)}
                {r.planName && !r.warningText && ` · ${r.planName}`}
              </div>
              {r.warningText && r.warning && <div className={`text-sm font-medium ${toneClass[WARNING_TONE[r.warning]]}`}>⚠ {r.warningText}</div>}
            </Link>
            {r.checkedInAt ? (
              <span className="shrink-0 rounded-lg bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-800">✓ {r.checkedInAt}</span>
            ) : (
              <button
                type="button"
                onClick={() => tap(r.id)}
                disabled={pending}
                className={buttonClass(r.warning && WARNING_TONE[r.warning] === "red" ? "danger" : "success", "shrink-0")}
              >
                {busyId === r.id && <Spinner />} Check in
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function OutcomeBanner({ outcome: o }: { outcome: CheckInOutcome }) {
  const text = warningText(o.warning, o);
  const red = o.warning !== null && WARNING_TONE[o.warning] === "red";
  const time = new Intl.DateTimeFormat("en-PK", { timeZone: "Asia/Karachi", hour: "numeric", minute: "2-digit" }).format(new Date(o.checkedInAt));
  return (
    <div role="status" className={`rounded-xl p-4 ring-1 ${red ? "bg-red-50 ring-red-300" : text ? "bg-amber-50 ring-amber-300" : "bg-emerald-50 ring-emerald-300"}`}>
      <p className={`text-lg font-semibold ${red ? "text-red-800" : text ? "text-amber-900" : "text-emerald-800"}`}>
        {o.already ? `${o.name} was already checked in at ${time}` : `✓ ${o.name} checked in`}
      </p>
      {text && <p className={`mt-1 font-medium ${red ? "text-red-800" : "text-amber-900"}`}>⚠ {text}</p>}
      {text && (
        <Link href={`/dashboard/members/${o.memberId}/pay`} className={buttonClass(red ? "danger" : "secondary", "mt-3 w-full")}>
          Record payment / Renew
        </Link>
      )}
    </div>
  );
}

export function TodayList({ rows }: { rows: { id: string; memberId: string; name: string; time: string; flag: string | null }[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function undo(id: string) {
    startTransition(async () => {
      const r = await undoCheckInAction(id);
      setConfirmId(null);
      if (!r.ok) return setError(r.error);
      router.refresh();
    });
  }

  return (
    <>
      {error && <Alert>{error}</Alert>}
      <ul className="divide-y divide-slate-100 rounded-xl bg-white text-sm ring-1 ring-slate-200">
        {rows.map((r) => (
          <li key={r.id} className="flex min-h-12 items-center gap-3 px-4 py-2">
            <span className="w-16 shrink-0 text-slate-500">{r.time}</span>
            <Link href={`/dashboard/customers/${r.memberId}`} className="min-w-0 flex-1 truncate font-medium">
              {r.name}
              {r.flag && <span className="ml-1 text-xs font-semibold text-red-700">⚠ {r.flag}</span>}
            </Link>
            {confirmId === r.id ? (
              <span className="flex shrink-0 gap-2">
                <button type="button" disabled={pending} onClick={() => undo(r.id)} className="min-h-11 font-medium text-red-700">
                  {pending ? <Spinner /> : "Remove"}
                </button>
                <button type="button" onClick={() => setConfirmId(null)} className="min-h-11 text-slate-500">
                  Keep
                </button>
              </span>
            ) : (
              <button type="button" onClick={() => setConfirmId(r.id)} className="min-h-11 shrink-0 text-slate-500 underline">
                Undo
              </button>
            )}
          </li>
        ))}
      </ul>
    </>
  );
}
