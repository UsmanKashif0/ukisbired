/** STAFF list + add a new staff member. */
import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { BackLink } from "@/components/back-link";
import { Card, EmptyState, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { resourceServices, resources, workingHours } from "@/lib/db/schema";
import { AddStaffForm } from "./add-staff-form";

export default async function StaffListPage() {
  const { business } = await requireAdmin();
  const db = getDb();
  const [people, links, hours] = await Promise.all([
    db.select().from(resources).where(eq(resources.businessId, business.id)).orderBy(asc(resources.sortOrder), asc(resources.name)),
    db.select().from(resourceServices).where(eq(resourceServices.businessId, business.id)),
    db.select().from(workingHours).where(eq(workingHours.businessId, business.id)),
  ]);

  return (
    <>
      <BackLink href="/dashboard/settings" label="Settings" />
      <PageTitle title="Staff & working hours" />
      {people.length === 0 ? (
        <EmptyState title="No staff yet">Add your first staff member below.</EmptyState>
      ) : (
        <ul className="mb-6 divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">
          {people.map((p) => {
            const serviceCount = links.filter((l) => l.resourceId === p.id).length;
            const days = new Set(hours.filter((h) => h.resourceId === p.id).map((h) => h.weekday)).size;
            const problem = p.active && (serviceCount === 0 || days === 0);
            return (
              <li key={p.id}>
                <Link href={`/dashboard/settings/staff/${p.id}`} className={`flex items-center gap-3 px-4 py-3 ${p.active ? "" : "opacity-60"}`}>
                  <div className="flex-1">
                    <div className="font-medium">
                      {p.name} {!p.active && <span className="ml-1 text-xs font-normal text-slate-500">(inactive)</span>}
                    </div>
                    <div className={`text-sm ${problem ? "text-amber-700" : "text-slate-500"}`}>
                      {p.title ? `${p.title} · ` : ""}
                      {serviceCount} service{serviceCount === 1 ? "" : "s"} · works {days} day{days === 1 ? "" : "s"} a week
                      {problem && " · can't be booked yet"}
                    </div>
                  </div>
                  <span aria-hidden className="text-slate-400">›</span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      <Card>
        <h2 className="mb-3 font-semibold">Add a staff member</h2>
        <AddStaffForm />
      </Card>
    </>
  );
}
