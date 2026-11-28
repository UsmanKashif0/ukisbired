/** BOOKING DETAILS: who, what, when, status buttons, and change/cancel. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { Card, PageTitle } from "@/components/ui";
import { NoShowFlag, StatusBadge } from "@/components/status-badge";
import { StatusActions } from "@/components/status-actions";
import { requireAdmin } from "@/lib/auth/current";
import { getAvailableSlots, isBookingError } from "@/lib/booking";
import { STATUS_EARLY_LIMIT_MINUTES } from "@/lib/booking/bookings";
import { getDb } from "@/lib/db/client";
import { getBookingDetail, getCatalog } from "@/lib/dashboard/queries";
import { SOURCE_LABEL, dateAndTime, phoneDisplay, timeRange } from "@/lib/format";
import { waNumber } from "@/lib/phone";
import { formatLocalDate, formatLocalTime, localToday, toLocalParts } from "@/lib/time";
import { ChangeBookingForm } from "./change-booking-form";

export default async function BookingPage({ params }: PageProps<"/dashboard/bookings/[id]">) {
  const { business } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();

  const db = getDb();
  const detail = await getBookingDetail(db, business.id, id);
  if (!detail) notFound();
  const { booking, customer, items, noShows } = detail;
  const tz = business.timezone;
  const now = new Date();
  const isClass = items.some((i) => i.classSessionId);
  const canChange = !isClass && (booking.status === "booked" || booking.status === "confirmed");
  const canMarkVisit = now.getTime() >= booking.startsAt.getTime() - STATUS_EARLY_LIMIT_MINUTES * 60_000;

  // Prepare the "change booking" picker with the booking's current choices.
  let changeForm = null;
  if (canChange) {
    const catalog = await getCatalog(db, business.id);
    const today = localToday(tz, now);
    const bookingDate = toLocalParts(booking.startsAt, tz).date;
    const currentDate = bookingDate < today ? today : bookingDate;
    const staffIds = [...new Set(items.map((i) => i.resourceId))];
    const staffId = staffIds.length === 1 ? staffIds[0] : null;
    const pickerItems = items.map((i) => ({ serviceId: i.serviceId, resourceId: staffId }));
    let initialSlots: { startsAt: string; label: string; staff: string[] }[] = [];
    try {
      initialSlots = (
        await getAvailableSlots(db, { businessId: business.id, items: pickerItems, date: currentDate, mode: "staff", now, ignoreBookingId: booking.id })
      ).map((s) => ({ startsAt: s.startsAt.toISOString(), label: formatLocalTime(s.startsAt, tz), staff: s.items.map((x) => x.resourceId) }));
    } catch (err) {
      if (!isBookingError(err)) throw err; // e.g. a service was switched off: just show no times
    }
    changeForm = (
      <ChangeBookingForm
        bookingId={booking.id}
        catalog={catalog}
        allowMultipleServices={business.type === "salon"}
        today={today}
        currentDate={currentDate}
        serviceIds={items.map((i) => i.serviceId)}
        staffId={staffId}
        initialSlots={initialSlots}
      />
    );
  }

  return (
    <>
      <PageTitle
        title={formatLocalDate(booking.startsAt, tz)}
        subtitle={timeRange(booking.startsAt, booking.endsAt, tz)}
        action={<StatusBadge status={booking.status} />}
      />

      <div className="space-y-4">
        {booking.needsAttention && booking.status !== "cancelled" && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">⚠ {booking.needsAttention}</p>
        )}

        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/dashboard/customers/${customer.id}`} className="text-lg font-semibold underline-offset-2 hover:underline">
              {customer.name}
            </Link>
            <NoShowFlag count={noShows} />
          </div>
          {customer.phone ? (
            <div className="mt-2 flex flex-wrap gap-2">
              <a href={`tel:${customer.phone}`} className="inline-flex min-h-11 items-center rounded-lg bg-slate-100 px-3 text-sm font-medium text-slate-800">
                📞 {phoneDisplay(customer.phone)}
              </a>
              <a
                href={`https://wa.me/${waNumber(customer.phone)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center rounded-lg bg-emerald-50 px-3 text-sm font-medium text-emerald-800"
              >
                WhatsApp
              </a>
            </div>
          ) : (
            <p className="mt-1 text-sm text-slate-500">Customer data deleted</p>
          )}
          {customer.optedOutAt && <p className="mt-2 text-sm text-slate-500">This customer asked not to receive messages.</p>}
        </Card>

        <Card>
          <h2 className="mb-2 text-sm font-semibold text-slate-500">{items.length > 1 ? "Services" : "Service"}</h2>
          <ul className="divide-y divide-slate-100">
            {items.map((item) => (
              <li key={item.id} className="flex items-start justify-between gap-3 py-2">
                <div>
                  <div className="font-medium">{item.serviceName}</div>
                  <div className="text-sm text-slate-500">with {item.resourceName}</div>
                  {item.classSessionId && (
                    <Link href={`/dashboard/classes/${item.classSessionId}`} className="text-sm text-teal-700 underline">
                      View class
                    </Link>
                  )}
                </div>
                <div className="text-sm whitespace-nowrap text-slate-600">{timeRange(item.startsAt, item.endsAt, tz)}</div>
              </li>
            ))}
          </ul>
          <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1 border-t border-slate-100 pt-3 text-sm">
            <dt className="text-slate-500">Booked via</dt>
            <dd>{SOURCE_LABEL[booking.source]}</dd>
            <dt className="text-slate-500">Created</dt>
            <dd>{dateAndTime(booking.createdAt, tz)}</dd>
            {booking.confirmedAt && (
              <>
                <dt className="text-slate-500">Confirmed</dt>
                <dd>{dateAndTime(booking.confirmedAt, tz)}</dd>
              </>
            )}
            {booking.cancelledAt && (
              <>
                <dt className="text-slate-500">Cancelled</dt>
                <dd>
                  {dateAndTime(booking.cancelledAt, tz)} by {booking.cancelledBy ?? "staff"}
                </dd>
              </>
            )}
            {booking.recoveredFromBookingId && (
              <>
                <dt className="text-slate-500">Slot</dt>
                <dd className="text-emerald-700">Recovered from a cancellation ✓</dd>
              </>
            )}
          </dl>
        </Card>

        <StatusActions bookingId={booking.id} status={booking.status} canMarkVisit={canMarkVisit} />
        {changeForm}
      </div>
    </>
  );
}
