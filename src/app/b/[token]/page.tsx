/**
 * CUSTOMER LINK PAGE: /b/<token>  (the link inside every reminder)
 * No login: the secret token identifies the booking.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { isBookingError } from "@/lib/booking/errors";
import { lastBookableDate } from "@/lib/booking/rules";
import { getDb } from "@/lib/db/client";
import { STATUS_LABEL, timeRange } from "@/lib/format";
import { getLinkView, rescheduleCatalog, type LinkView } from "@/lib/public/customer-link";
import { clientIp } from "@/lib/security/request";
import { formatLocalDate, localToday, toLocalParts } from "@/lib/time";
import { LinkActions } from "./link-actions";

export const metadata: Metadata = {
  title: "Your booking",
  robots: { index: false, follow: false }, // never in search engines
  referrer: "no-referrer", // don't leak the secret link to other websites
};

export default async function CustomerLinkPage({ params }: PageProps<"/b/[token]">) {
  await connection(); // always fresh
  const { token } = await params;
  const db = getDb();
  const now = new Date();

  let view: LinkView;
  try {
    view = await getLinkView(db, token, await clientIp(), now);
  } catch (err) {
    if (!isBookingError(err)) throw err;
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col items-center justify-center px-4 py-16 text-center">
        <p className="text-5xl">⏰</p>
        <h1 className="mt-4 text-xl font-semibold">This link has expired</h1>
        <p className="mt-2 text-slate-500">
          {err.code === "RATE_LIMITED"
            ? err.message
            : "Links stop working once the appointment time has passed, or if the link was copied incorrectly. Please contact the business if you need help."}
        </p>
      </main>
    );
  }

  const tz = view.business.timezone;
  const today = localToday(tz, now);
  const bookingDate = toLocalParts(view.startsAt, tz).date;
  const catalog = view.canReschedule ? await rescheduleCatalog(db, view.business.id, view.items.map((i) => i.serviceId)) : { services: [], resources: [] };
  const staffIds = [...new Set(view.items.map((i) => i.resourceId))];
  const cancelled = view.status === "cancelled";

  return (
    <main className="mx-auto w-full max-w-md flex-1 px-4 pt-6 pb-8">
      <p className="text-sm font-medium text-teal-700">Your booking</p>
      <h1 className="text-2xl font-semibold">{view.business.name}</h1>
      {view.business.address && <p className="text-sm text-slate-500">{view.business.address}</p>}

      <div className={`mt-5 rounded-xl bg-white p-5 shadow-sm ring-1 ${cancelled ? "ring-slate-200 opacity-70" : "ring-slate-200"}`}>
        <p className="text-sm text-slate-500">Hi {view.customer.name.split(" ")[0]},</p>
        <p className={`mt-1 text-xl font-semibold ${cancelled ? "line-through" : ""}`}>{formatLocalDate(view.startsAt, tz)}</p>
        <p className={`text-lg ${cancelled ? "line-through" : ""}`}>{timeRange(view.startsAt, view.endsAt, tz)}</p>
        <p className="mt-2 text-slate-700">
          {view.items.map((i) => i.serviceName).join(" + ")} with {[...new Set(view.items.map((i) => i.resourceName))].join(" & ")}
        </p>
        <p className="mt-3">
          <span
            className={`inline-flex rounded-full px-2.5 py-0.5 text-sm font-medium ring-1 ${
              view.status === "confirmed"
                ? "bg-emerald-50 text-emerald-800 ring-emerald-300"
                : cancelled
                  ? "bg-slate-100 text-slate-600 ring-slate-300"
                  : "bg-amber-50 text-amber-900 ring-amber-300"
            }`}
          >
            {view.status === "booked" ? "Waiting for your confirmation" : STATUS_LABEL[view.status as keyof typeof STATUS_LABEL]}
          </span>
        </p>
      </div>

      <div className="mt-5">
        <LinkActions
          token={token}
          canConfirm={view.canConfirm}
          canCancel={view.canCancel}
          canReschedule={view.canReschedule}
          optedOut={view.customer.optedOut}
          businessPhone={view.business.phone}
          catalog={catalog}
          serviceIds={view.items.map((i) => i.serviceId)}
          staffId={staffIds.length === 1 ? staffIds[0] : null}
          today={today}
          maxDate={lastBookableDate(view.business, now)}
          initialDate={bookingDate > today ? bookingDate : today}
          allowMultipleServices={view.business.type === "salon"}
        />
      </div>

      {cancelled && (
        <p className="mt-6 text-center text-sm">
          <Link href={`/book/${view.business.slug}`} className="font-medium text-teal-700 underline">
            Make a new booking
          </Link>
        </p>
      )}
      <p className="mt-6 text-center text-xs text-slate-400">All times are Pakistan time (PKT).</p>
    </main>
  );
}
