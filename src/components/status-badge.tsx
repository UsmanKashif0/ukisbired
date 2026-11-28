import type { BookingStatus } from "@/lib/booking/bookings";
import { REPEAT_NO_SHOW_THRESHOLD, STATUS_LABEL, STATUS_STYLE } from "@/lib/format";

export function StatusBadge({ status }: { status: BookingStatus }) {
  return (
    <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ring-1 ${STATUS_STYLE[status]}`}>
      {STATUS_LABEL[status]}
    </span>
  );
}

/** Warning shown next to customers who often don't turn up. We only warn; we never block them. */
export function NoShowFlag({ count }: { count: number }) {
  if (count < REPEAT_NO_SHOW_THRESHOLD) return null;
  return (
    <span
      title={`${count} no-shows in the past`}
      className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900 ring-1 ring-amber-300"
    >
      ⚠ {count} no-shows
    </span>
  );
}
