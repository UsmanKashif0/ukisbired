/**
 * TODAY (day view): the receptionist's main screen.
 * Shows one day's appointments in time order, the day's classes (gyms),
 * and quick status buttons. ?date=YYYY-MM-DD shows another day,
 * ?staff=<id> filters to one staff member.
 */
import Link from "next/link";
import { BookingCard } from "@/components/booking-card";
import { ClassCard } from "@/components/class-card";
import { DateNav, parseDateParam } from "@/components/date-nav";
import { Alert, EmptyState, LinkButton, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { countNeedsAttention, getCatalog, getDayAgenda } from "@/lib/dashboard/queries";
import { countDueMessages } from "@/lib/messaging/click-to-send";
import { localToday, localToUtc } from "@/lib/time";

export default async function TodayPage({ searchParams }: PageProps<"/dashboard">) {
  const { business } = await requireAdmin();
  const params = await searchParams;
  const tz = business.timezone;
  const now = new Date();
  const today = localToday(tz, now);
  const date = parseDateParam(params.date, today);
  const staffId = typeof params.staff === "string" ? params.staff : undefined;

  const db = getDb();
  const [catalog, agenda, attention, messagesDue] = await Promise.all([
    getCatalog(db, business.id),
    getDayAgenda(db, business, date, { resourceId: staffId && /^[0-9a-f-]{36}$/.test(staffId) ? staffId : undefined }),
    countNeedsAttention(db, business.id, now),
    countDueMessages(db, business.id, now),
  ]);

  const active = agenda.appointments.filter((a) => a.status !== "cancelled");
  const counts = {
    total: active.length,
    confirmed: active.filter((a) => a.status === "confirmed").length,
    arrived: active.filter((a) => a.status === "arrived" || a.status === "completed").length,
    noShow: active.filter((a) => a.status === "no_show").length,
  };
  const dateLabel = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(localToUtc(date, 12 * 60, tz));
  const staffQuery = staffId ? `&staff=${staffId}` : "";

  return (
    <>
      <PageTitle
        title={date === today ? "Today" : dateLabel}
        subtitle={date === today ? dateLabel : undefined}
        action={
          <LinkButton href="/dashboard/checkin" variant="success" className="shrink-0">
            ✓ Check in
          </LinkButton>
        }
      />
      <DateNav basePath="/dashboard" date={date} today={today} extraQuery={staffQuery} />
      {messagesDue > 0 && (
        <Link
          href="/dashboard/reminders"
          className="mb-3 flex items-center justify-between rounded-lg bg-emerald-50 px-3 py-3 text-sm font-medium text-emerald-900 ring-1 ring-emerald-300"
        >
          <span>
            💬 {messagesDue} message{messagesDue === 1 ? "" : "s"} to send
          </span>
          <span aria-hidden>Send now ›</span>
        </Link>
      )}
      {attention > 0 && (
        <Link
          href="/dashboard/attention"
          className="mb-4 flex items-center justify-between rounded-lg bg-amber-50 px-3 py-3 text-sm font-medium text-amber-900 ring-1 ring-amber-300"
        >
          <span>
            ⚠ {attention} upcoming booking{attention === 1 ? " needs" : "s need"} attention
          </span>
          <span aria-hidden>›</span>
        </Link>
      )}
      {typeof params.created === "string" && (
        <div className="mb-4">
          <Alert tone="success">✓ Booking saved.</Alert>
        </div>
      )}

      {/* Quick numbers for the day */}
      <dl className="mb-4 grid grid-cols-4 gap-2 text-center">
        {[
          ["Bookings", counts.total],
          ["Confirmed", counts.confirmed],
          ["Arrived", counts.arrived],
          ["No-show", counts.noShow],
        ].map(([label, value]) => (
          <div key={label} className="rounded-lg bg-white px-1 py-2 ring-1 ring-slate-200">
            <dt className="text-[11px] text-slate-500">{label}</dt>
            <dd className="text-lg font-semibold">{value}</dd>
          </div>
        ))}
      </dl>

      {/* Filter by staff member */}
      {catalog.resources.length > 1 && (
        <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
          <FilterChip href={`/dashboard?date=${date}`} active={!staffId} label="Everyone" />
          {catalog.resources.map((r) => (
            <FilterChip key={r.id} href={`/dashboard?date=${date}&staff=${r.id}`} active={staffId === r.id} label={r.name} />
          ))}
        </div>
      )}

      {agenda.classes.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Classes</h2>
          <ul className="space-y-3">
            {agenda.classes.map((c) => (
              <ClassCard key={c.id} session={c} tz={tz} />
            ))}
          </ul>
        </section>
      )}

      <section>
        {agenda.classes.length > 0 && (
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Appointments</h2>
        )}
        {agenda.appointments.length === 0 ? (
          <EmptyState title="No appointments on this day">
            <Link href={`/dashboard/bookings/new?date=${date}`} className="font-medium text-teal-700 underline">
              Add a booking
            </Link>
          </EmptyState>
        ) : (
          <ul className="space-y-3">
            {agenda.appointments.map((b) => (
              <BookingCard key={b.id} booking={b} tz={tz} now={now} />
            ))}
          </ul>
        )}
      </section>
    </>
  );
}

function FilterChip({ href, active, label }: { href: string; active: boolean; label: string }) {
  return (
    <Link
      href={href}
      className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ring-1 ${
        active ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300"
      }`}
    >
      {label}
    </Link>
  );
}
