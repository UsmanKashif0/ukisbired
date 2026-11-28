/** NEW BOOKING page (phone calls and walk-ins). */
import { parseDateParam } from "@/components/date-nav";
import { PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { getCatalog } from "@/lib/dashboard/queries";
import { customers } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { localToday } from "@/lib/time";
import { NewBookingForm } from "./new-booking-form";

export default async function NewBookingPage({ searchParams }: PageProps<"/dashboard/bookings/new">) {
  const { business } = await requireAdmin();
  const params = await searchParams;
  const today = localToday(business.timezone);
  const date = parseDateParam(params.date, today);
  const db = getDb();
  const catalog = await getCatalog(db, business.id);

  // "+ Book" from a customer's page pre-fills their phone and name.
  let initialCustomer: { name: string; phone: string } | undefined;
  if (typeof params.customer === "string" && /^[0-9a-f-]{36}$/.test(params.customer)) {
    const [c] = await db
      .select()
      .from(customers)
      .where(and(eq(customers.id, params.customer), eq(customers.businessId, business.id)));
    if (c?.phone) initialCustomer = { name: c.name, phone: c.phone };
  }

  return (
    <>
      <PageTitle title="New booking" subtitle="For phone calls and walk-ins" />
      <NewBookingForm
        catalog={catalog}
        // Salons often do several services in one visit.
        allowMultipleServices={business.type === "salon"}
        today={today}
        initialDate={date < today ? today : date}
        timezone={business.timezone}
        isGym={business.type === "gym"}
        initialCustomer={initialCustomer}
      />
    </>
  );
}
