/**
 * WEEK view: seven days, each with its bookings in a compact list.
 * Phones are narrow, so the week is shown as a vertical list of days
 * (easier to read than a tiny 7-column grid).
 */
import Link from "next/link";
import { DateNav, parseDateParam } from "@/components/date-nav";
import { StatusBadge } from "@/components/status-badge";
import { PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { getCatalog, getWeekAgenda } from "@/lib/dashboard/queries";
import { addDays, formatLocalTime, localToUtc, localToday, weekdayOf } from "@/lib/time";

export default async function WeekPage({ searchParams }: PageProps<"/dashboard/week">) {
  const { business } = await requireAdmin();
  const params = await searchParams;
  const tz = business.timezone;
  const today = localToday(tz);
  // Weeks start on Monday.
  const monday = (d: string) => addDays(d, -((weekdayOf(d) + 6) % 7));
  const start = monday(parseDateParam(params.date, today));
  const staffId = typeof params.staff === "string" && /^[0-9a-f-]{36}$/.test(params.staff) ? params.staff : undefined;

  const db = getDb();
  const [catalog, days] = await Promise.all([
    getCatalog(db, business.id),
    getWeekAgenda(db, business, start, { resourceId: staffId }),
  ]);
  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(localToUtc(d, 12 * 60, tz));
  const total = days.reduce((n, d) => n + d.appointments.length, 0);
  const staffQuery = staffId ? `&staff=${staffId}` : "";

  return (
    <>
      <PageTitle
        title="Week"
        subtitle={`${fmt(start, { day: "numeric", month: "short" })} – ${fmt(addDays(start, 6), { day: "numeric", month: "short" })} · ${total} bookings`}
      />
      <DateNav basePath="/dashboard/week" date={start} today={monday(today)} step={7} extraQuery={staffQuery} />

      {catalog.resources.length > 1 && (
        <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
          {[{ id: undefined, name: "Everyone" }, ...catalog.resources].map((r) => (
            <Link
              key={r.id ?? "all"}
              href={`/dashboard/week?date=${start}${r.id ? `&staff=${r.id}` : ""}`}
              className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ring-1 ${
                staffId === r.id ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300"
              }`}
            >
              {r.name}
            </Link>
          ))}
        </div>
      )}

      <div className="space-y-4">
        {days.map((day) => (
          <section key={day.date} className="rounded-xl bg-white ring-1 ring-slate-200">
            <Link
              href={`/dashboard?date=${day.date}${staffQuery}`}
              className={`flex items-center justify-between rounded-t-xl px-4 py-2 ${day.date === today ? "bg-teal-50" : "bg-slate-50"}`}
            >
              <span className="font-semibold">
                {fmt(day.date, { weekday: "short", day: "numeric", month: "short" })}
                {day.date === today && <span className="ml-2 text-xs font-medium text-teal-700">Today</span>}
              </span>
              <span className="text-sm text-slate-500">
                {day.appointments.length} booking{day.appointments.length === 1 ? "" : "s"}
                {day.classes.length > 0 && ` · ${day.classes.length} class${day.classes.length === 1 ? "" : "es"}`} ›
              </span>
            </Link>
            {day.appointments.length + day.classes.length === 0 ? (
              <p className="px-4 py-3 text-sm text-slate-400">Nothing booked</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {day.classes.map((c) => (
                  <li key={c.id}>
                    <Link href={`/dashboard/classes/${c.id}`} className="flex items-center gap-3 px-4 py-2 text-sm">
                      <span className="w-16 shrink-0 font-medium whitespace-nowrap">{formatLocalTime(c.startsAt, tz)}</span>
                      <span className="flex-1 truncate">
                        {c.serviceName} <span className="text-slate-400">· {c.trainerName}</span>
                      </span>
                      <span className={c.isFull ? "font-semibold text-red-700" : "text-slate-500"}>
                        {c.isFull ? "Full" : `${c.seatsTaken}/${c.capacity}`}
                      </span>
                    </Link>
                  </li>
                ))}
                {day.appointments.map((b) => (
                  <li key={b.id}>
                    <Link href={`/dashboard/bookings/${b.id}`} className="flex items-center gap-3 px-4 py-2 text-sm">
                      <span className="w-16 shrink-0 font-medium whitespace-nowrap">{formatLocalTime(b.startsAt, tz)}</span>
                      <span className="min-w-0 flex-1 truncate">
                        {b.customer.name} <span className="text-slate-400">· {b.items.map((i) => i.serviceName).join(" + ")}</span>
                      </span>
                      <StatusBadge status={b.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    </>
  );
}
