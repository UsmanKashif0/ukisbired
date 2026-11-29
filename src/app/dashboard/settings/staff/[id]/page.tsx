/** ONE STAFF MEMBER: details, services they do, weekly working hours. */
import { and, asc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { Alert, Card, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { resourceServices, resources, services, workingHours } from "@/lib/db/schema";
import { minuteToHHMM } from "@/lib/time";
import { HoursEditor, StaffDetailsForm, StaffServicesForm } from "./staff-forms";

export default async function StaffPage({ params, searchParams }: PageProps<"/dashboard/settings/staff/[id]">) {
  const { business } = await requireAdmin();
  const { id } = await params;
  const isNew = (await searchParams).new === "1";
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [person] = await db.select().from(resources).where(and(eq(resources.id, id), eq(resources.businessId, business.id)));
  if (!person) notFound();

  const [allServices, links, hours] = await Promise.all([
    db
      .select()
      .from(services)
      .where(and(eq(services.businessId, business.id), eq(services.active, true)))
      .orderBy(asc(services.sortOrder), asc(services.name)),
    db.select().from(resourceServices).where(eq(resourceServices.resourceId, id)),
    db.select().from(workingHours).where(eq(workingHours.resourceId, id)).orderBy(asc(workingHours.startMinute)),
  ]);

  return (
    <>
      <BackLink href="/dashboard/settings/staff" label="Staff" />
      <PageTitle title={person.name} subtitle={person.title ?? undefined} />
      <div className="space-y-4">
        {isNew && <Alert tone="info">Now choose what {person.name} does and when they work, so customers can book them.</Alert>}
        <Card>
          <h2 className="mb-3 font-semibold">Details</h2>
          <StaffDetailsForm id={person.id} name={person.name} title={person.title ?? ""} active={person.active} />
        </Card>
        <Card>
          <h2 className="mb-1 font-semibold">Services</h2>
          <p className="mb-3 text-sm text-slate-500">What can customers book with {person.name}?</p>
          <StaffServicesForm
            id={person.id}
            services={allServices.map((s) => ({ id: s.id, name: s.name, kind: s.kind, durationMinutes: s.durationMinutes }))}
            selected={links.map((l) => l.serviceId)}
          />
        </Card>
        <Card>
          <h2 className="mb-1 font-semibold">Weekly working hours</h2>
          <p className="mb-1 text-sm text-slate-500">
            Customers can only book inside these times. For leave or holidays, use Time off instead.
          </p>
          <HoursEditor
            id={person.id}
            initial={hours.map((h) => ({ weekday: h.weekday, start: minuteToHHMM(h.startMinute), end: h.endMinute === 1440 ? "24:00" : minuteToHHMM(h.endMinute) }))}
          />
        </Card>
      </div>
    </>
  );
}
