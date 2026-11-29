/**
 * PUBLIC BOOKING PAGE: /book/<slug>
 * The link a business puts in its Instagram bio and WhatsApp status.
 */
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { getDb } from "@/lib/db/client";
import { describeMinutes, lastBookableDate } from "@/lib/booking/rules";
import { findBusinessBySlug, getPublicCatalog } from "@/lib/public/booking";
import { issueFormToken } from "@/lib/security/form-token";
import { turnstileSiteKey, isTurnstileEnabled } from "@/lib/security/turnstile";
import { localToday } from "@/lib/time";
import { PublicBookingForm } from "./public-booking-form";

export async function generateMetadata({ params }: PageProps<"/book/[slug]">): Promise<Metadata> {
  const { slug } = await params;
  const business = await findBusinessBySlug(getDb(), slug);
  if (!business) return { title: "Booking link not found" };
  return {
    title: `Book at ${business.name}`,
    description: `Book your appointment at ${business.name} online in under a minute.`,
    robots: { index: false }, // booking pages don't need to appear in Google
  };
}

export default async function PublicBookingPage({ params }: PageProps<"/book/[slug]">) {
  await connection(); // always render fresh (new form ticket, live availability)
  const { slug } = await params;
  const db = getDb();
  const business = await findBusinessBySlug(db, slug);
  if (!business) notFound();
  const catalog = await getPublicCatalog(db, business.id);
  const now = new Date();
  const today = localToday(business.timezone, now);

  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-4 pt-6 pb-4">
      <header className="mb-5">
        <p className="text-sm font-medium text-teal-700">Book an appointment</p>
        <h1 className="text-2xl font-semibold">{business.name}</h1>
        {(business.address || business.phone) && (
          <p className="mt-1 text-sm text-slate-500">
            {business.address}
            {business.address && business.phone && " · "}
            {business.phone && (
              <a href={`tel:${business.phone}`} className="text-teal-700 underline">
                {business.phone}
              </a>
            )}
          </p>
        )}
      </header>

      {catalog.services.length === 0 ? (
        <div className="rounded-xl bg-white p-6 text-center ring-1 ring-slate-200">
          <p className="font-medium">Online booking isn&apos;t available right now.</p>
          {business.phone && (
            <p className="mt-2 text-slate-600">
              Please call us on{" "}
              <a href={`tel:${business.phone}`} className="font-medium text-teal-700 underline">
                {business.phone}
              </a>
              .
            </p>
          )}
        </div>
      ) : (
        <>
          {catalog.hasPhoneOnlyClasses && (
            <p className="mb-4 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">
              Group classes are booked by phone{business.phone ? ` – call ${business.phone}` : ""}.
            </p>
          )}
          <PublicBookingForm
            slug={business.slug}
            businessName={business.name}
            businessPhone={business.phone}
            catalog={catalog}
            allowMultipleServices={business.type === "salon"}
            today={today}
            maxDate={lastBookableDate(business, now)}
            formToken={issueFormToken(now)}
            turnstileSiteKey={isTurnstileEnabled() ? turnstileSiteKey() : ""}
          />
        </>
      )}

      <footer className="mt-6 space-y-1 text-center text-xs text-slate-400">
        <p>
          All times are Pakistan time (PKT).
          {business.minNoticeMinutes > 0 && ` Online bookings need ${describeMinutes(business.minNoticeMinutes)} notice.`}
        </p>
        <p>We only keep your name, number and booking details.</p>
      </footer>
    </main>
  );
}
