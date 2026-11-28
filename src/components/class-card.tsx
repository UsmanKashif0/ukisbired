/** A gym class in a list: time, name, trainer and how many seats are left. */
import Link from "next/link";
import type { ClassSessionSummary } from "@/lib/booking/classes";
import { formatLocalTime } from "@/lib/time";

export function ClassCard({ session, tz }: { session: ClassSessionSummary; tz: string }) {
  const pct = Math.min(100, Math.round((session.seatsTaken / session.capacity) * 100));
  return (
    <li>
      <Link
        href={`/dashboard/classes/${session.id}`}
        className={`block rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 hover:ring-teal-400 ${session.cancelled ? "opacity-50" : ""}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-semibold text-slate-900">
              {formatLocalTime(session.startsAt, tz)} · {session.serviceName}
            </div>
            <div className="text-sm text-slate-500">with {session.trainerName}</div>
          </div>
          {session.cancelled ? (
            <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-500">Cancelled</span>
          ) : session.isFull ? (
            <span className="rounded-full bg-red-50 px-2 py-0.5 text-xs font-semibold text-red-700 ring-1 ring-red-200">Full</span>
          ) : (
            <span className="text-sm font-medium text-slate-700">{session.seatsLeft} left</span>
          )}
        </div>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-100">
          <div className={`h-full ${session.isFull ? "bg-red-500" : "bg-teal-600"}`} style={{ width: `${pct}%` }} />
        </div>
        <div className="mt-1 text-xs text-slate-500">
          {session.seatsTaken} / {session.capacity} booked
        </div>
      </Link>
    </li>
  );
}
