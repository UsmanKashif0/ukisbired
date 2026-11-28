/** CLASSES (gyms): this week's class sessions with seats left. */
import { ClassCard } from "@/components/class-card";
import { DateNav, parseDateParam } from "@/components/date-nav";
import { EmptyState, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { listClassSessions } from "@/lib/booking";
import { getDb } from "@/lib/db/client";
import { addDays, localToUtc, localToday, startOfLocalDay, toLocalParts } from "@/lib/time";

export default async function ClassesPage({ searchParams }: PageProps<"/dashboard/classes">) {
  const { business } = await requireAdmin();
  const params = await searchParams;
  const tz = business.timezone;
  const today = localToday(tz);
  const start = parseDateParam(params.date, today);
  const sessions = await listClassSessions(getDb(), business.id, startOfLocalDay(start, tz), startOfLocalDay(addDays(start, 7), tz));

  // Group by day
  const byDay = new Map<string, typeof sessions>();
  for (const s of sessions) {
    const d = toLocalParts(s.startsAt, tz).date;
    byDay.set(d, [...(byDay.get(d) ?? []), s]);
  }
  const dayLabel = (d: string) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, weekday: "long", day: "numeric", month: "short" }).format(localToUtc(d, 720, tz));

  return (
    <>
      <PageTitle title="Classes" subtitle="Next 7 days · tap a class to add members" />
      <DateNav basePath="/dashboard/classes" date={start} today={today} step={7} />
      {sessions.length === 0 ? (
        <EmptyState title="No classes in these 7 days" />
      ) : (
        <div className="space-y-6">
          {[...byDay.entries()].map(([day, list]) => (
            <section key={day}>
              <h2 className="mb-2 text-sm font-semibold text-slate-500">
                {dayLabel(day)}
                {day === today && <span className="ml-2 text-teal-700">Today</span>}
              </h2>
              <ul className="space-y-3">
                {list.map((s) => (
                  <ClassCard key={s.id} session={s} tz={tz} />
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </>
  );
}
