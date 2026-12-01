/** TRAINING SESSIONS: the kinds of personal training members can book (e.g. "Personal Training 60 min"). */
import { asc, eq } from "drizzle-orm";
import Link from "next/link";
import { BackLink } from "@/components/back-link";
import { Alert, Card, EmptyState, PageTitle } from "@/components/ui";
import { requireOwner } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { resourceServices, services } from "@/lib/db/schema";
import { pkr } from "@/lib/format";
import { ServiceForm } from "./service-form";

export default async function ServicesPage({ searchParams }: PageProps<"/dashboard/settings/services">) {
  const { business } = await requireOwner();
  const added = (await searchParams).added === "1";
  const db = getDb();
  const [list, links] = await Promise.all([
    db.select().from(services).where(eq(services.businessId, business.id)).orderBy(asc(services.sortOrder), asc(services.name)),
    db.select().from(resourceServices).where(eq(resourceServices.businessId, business.id)),
  ]);

  return (
    <>
      <BackLink href="/dashboard/settings" label="Settings" />
      <PageTitle title="Training sessions" subtitle="The kinds of personal training session members can book." />
      {added && (
        <div className="mb-4">
          <Alert tone="success">✓ Added. Now tick it on each trainer who does it (Settings › Trainers & hours).</Alert>
        </div>
      )}
      {list.length === 0 ? (
        <EmptyState title="No training sessions yet">Add your first one below, e.g. Personal Training 60 min.</EmptyState>
      ) : (
        <ul className="mb-6 divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">
          {list.map((s) => {
            const staffCount = links.filter((l) => l.serviceId === s.id).length;
            return (
              <li key={s.id}>
                <Link href={`/dashboard/settings/services/${s.id}`} className={`flex items-center gap-3 px-4 py-3 ${s.active ? "" : "opacity-60"}`}>
                  <div className="flex-1">
                    <div className="font-medium">
                      {s.name}
                      {!s.active && <span className="ml-1 text-xs font-normal text-slate-500">(inactive)</span>}
                    </div>
                    <div className={`text-sm ${s.active && staffCount === 0 ? "text-amber-700" : "text-slate-500"}`}>
                      {s.durationMinutes} min
                      {s.pricePkr != null && ` · ${pkr(s.pricePkr)}`}
                      {!s.bookableOnline && " · phone only"}
                      {s.active && staffCount === 0 && " · no trainer assigned yet"}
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
        <h2 className="mb-3 font-semibold">Add a training session</h2>
        <ServiceForm />
      </Card>
    </>
  );
}
