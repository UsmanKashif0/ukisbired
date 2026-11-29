/**
 * NEEDS ATTENTION: upcoming bookings affected by a settings change
 * (call the customer and reschedule or cancel), and members of cancelled
 * classes who still need to be told.
 */
import Link from "next/link";
import { StatusBadge } from "@/components/status-badge";
import { EmptyState, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { listNeedsAttention } from "@/lib/dashboard/queries";
import { dateAndTime, phoneDisplay } from "@/lib/format";
import { waNumber } from "@/lib/phone";
import { DismissButton } from "./dismiss-button";

export default async function NeedsAttentionPage() {
  const { business } = await requireAdmin();
  const list = await listNeedsAttention(getDb(), business.id);

  return (
    <>
      <PageTitle title="Needs attention" subtitle="Upcoming bookings affected by changes" />
      {list.length === 0 ? (
        <EmptyState title="All clear ✓">No upcoming bookings are affected by changes to hours, staff or time off.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {list.map((b) => (
            <li key={b.id} className="rounded-xl bg-white p-4 ring-1 ring-amber-300">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{dateAndTime(b.startsAt, business.timezone)}</span>
                <StatusBadge status={b.status} />
              </div>
              <div className="mt-1">
                <Link href={`/dashboard/customers/${b.customerId}`} className="font-medium underline-offset-2 hover:underline">
                  {b.customerName}
                </Link>
                {b.customerPhone && (
                  <>
                    {" · "}
                    <a href={`tel:${b.customerPhone}`} className="text-teal-700 underline">
                      {phoneDisplay(b.customerPhone)}
                    </a>
                    {" · "}
                    <a href={`https://wa.me/${waNumber(b.customerPhone)}`} target="_blank" rel="noopener noreferrer" className="text-emerald-700 underline">
                      WhatsApp
                    </a>
                  </>
                )}
              </div>
              <p className="mt-2 text-sm text-amber-900">⚠ {b.needsAttention}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {b.status === "cancelled" ? (
                  <DismissButton bookingId={b.id} />
                ) : (
                  <Link href={`/dashboard/bookings/${b.id}`} className="inline-flex min-h-11 items-center rounded-lg bg-teal-700 px-4 text-sm font-medium text-white">
                    Reschedule or cancel
                  </Link>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
