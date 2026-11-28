/** One appointment in the day list: time, customer, services, status and quick actions. */
import Link from "next/link";
import type { AgendaBooking } from "@/lib/dashboard/queries";
import { SOURCE_LABEL, phoneDisplay } from "@/lib/format";
import { formatLocalTime } from "@/lib/time";
import { NoShowFlag, StatusBadge } from "./status-badge";
import { StatusActions } from "./status-actions";
import { STATUS_EARLY_LIMIT_MINUTES } from "@/lib/booking/bookings";

export function BookingCard({ booking, tz, now }: { booking: AgendaBooking; tz: string; now: Date }) {
  const cancelled = booking.status === "cancelled";
  const canMarkVisit = now.getTime() >= booking.startsAt.getTime() - STATUS_EARLY_LIMIT_MINUTES * 60_000;
  const staff = [...new Set(booking.items.map((i) => i.resourceName))].join(", ");

  return (
    <li className={`rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200 ${cancelled ? "opacity-60" : ""}`}>
      <div className="flex items-start gap-3">
        <div className="w-[4.75rem] shrink-0 whitespace-nowrap">
          <div className="text-base font-semibold text-slate-900">{formatLocalTime(booking.startsAt, tz)}</div>
          <div className="text-xs text-slate-500">{formatLocalTime(booking.endsAt, tz)}</div>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/dashboard/bookings/${booking.id}`} className="truncate font-medium text-slate-900 underline-offset-2 hover:underline">
              {booking.customer.name}
            </Link>
            <StatusBadge status={booking.status} />
            <NoShowFlag count={booking.customer.noShows} />
          </div>
          <div className="mt-0.5 text-sm text-slate-600">
            {booking.items.map((i) => i.serviceName).join(" + ")}
            {staff && <span className="text-slate-400"> · {staff}</span>}
          </div>
          <div className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-slate-500">
            {booking.customer.phone && (
              <a href={`tel:${booking.customer.phone}`} className="text-teal-700 underline-offset-2 hover:underline">
                {phoneDisplay(booking.customer.phone)}
              </a>
            )}
            <span>{SOURCE_LABEL[booking.source]}</span>
          </div>
        </div>
      </div>

      {booking.needsAttention && !cancelled && (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
          ⚠ {booking.needsAttention}
        </p>
      )}

      <StatusActions bookingId={booking.id} status={booking.status} canMarkVisit={canMarkVisit} compact />
    </li>
  );
}
