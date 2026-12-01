/** TIME OFF: upcoming leave / closures, and a form to add more. */
import { and, asc, eq } from "drizzle-orm";
import { BackLink } from "@/components/back-link";
import { Card, EmptyState, PageTitle } from "@/components/ui";
import { requireOwner } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { resources } from "@/lib/db/schema";
import { dateAndTime } from "@/lib/format";
import { listUpcomingTimeOff } from "@/lib/settings/time-off";
import { formatLocalDate, localToday, toLocalParts } from "@/lib/time";
import { AddTimeOffForm, DeleteTimeOffButton } from "./time-off-forms";

export default async function TimeOffPage() {
  const { business } = await requireOwner();
  const tz = business.timezone;
  const db = getDb();
  const [list, staff] = await Promise.all([
    listUpcomingTimeOff(db, business.id),
    db
      .select({ id: resources.id, name: resources.name })
      .from(resources)
      .where(and(eq(resources.businessId, business.id), eq(resources.active, true)))
      .orderBy(asc(resources.sortOrder)),
  ]);

  /** Whole days read nicer as "Wed, 2 Dec – Fri, 4 Dec". */
  function describe(startsAt: Date, endsAt: Date) {
    const s = toLocalParts(startsAt, tz);
    const e = toLocalParts(endsAt, tz);
    if (s.minute === 0 && e.minute === 0) {
      const lastDay = new Date(endsAt.getTime() - 1);
      const first = formatLocalDate(startsAt, tz);
      const last = formatLocalDate(lastDay, tz);
      return first === last ? `${first} (all day)` : `${first} – ${last}`;
    }
    return `${dateAndTime(startsAt, tz)} – ${dateAndTime(endsAt, tz)}`;
  }

  return (
    <>
      <BackLink href="/dashboard/settings" label="Settings" />
      <PageTitle title="Time off & holidays" subtitle="Nobody can book during these times" />
      {list.length === 0 ? (
        <div className="mb-6">
          <EmptyState title="No upcoming time off" />
        </div>
      ) : (
        <ul className="mb-6 space-y-2">
          {list.map((t) => (
            <li key={t.id} className="flex items-center gap-3 rounded-xl bg-white p-4 ring-1 ring-slate-200">
              <div className="flex-1">
                <div className="font-medium">{t.resourceName ?? "Whole business closed"}</div>
                <div className="text-sm text-slate-600">{describe(t.startsAt, t.endsAt)}</div>
                {t.reason && <div className="text-sm text-slate-500">{t.reason}</div>}
              </div>
              <DeleteTimeOffButton id={t.id} />
            </li>
          ))}
        </ul>
      )}
      <Card>
        <h2 className="mb-1 font-semibold">Add time off</h2>
        <p className="mb-3 text-sm text-slate-500">Bookings already made during this time are flagged so you can call those customers.</p>
        <AddTimeOffForm staff={staff} today={localToday(tz)} />
      </Card>
    </>
  );
}
