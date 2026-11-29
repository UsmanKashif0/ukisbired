/** ONE CLASS: who's booked, seats left, add a member, mark attendance. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { NoShowFlag, StatusBadge } from "@/components/status-badge";
import { StatusActions } from "@/components/status-actions";
import { Card, EmptyState, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { STATUS_EARLY_LIMIT_MINUTES } from "@/lib/booking/bookings";
import { getDb } from "@/lib/db/client";
import { getClassRoster } from "@/lib/dashboard/queries";
import { phoneDisplay, timeRange } from "@/lib/format";
import { formatLocalDate } from "@/lib/time";
import { AddMemberForm } from "./add-member-form";
import { ClassAdmin } from "./class-admin";

export default async function ClassPage({ params }: PageProps<"/dashboard/classes/[id]">) {
  const { business } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const roster = await getClassRoster(getDb(), business.id, id);
  if (!roster) notFound();
  const { session, serviceName, trainerName, seatsTaken, isFull, people } = roster;
  const tz = business.timezone;
  const now = new Date();
  const started = session.startsAt.getTime() < now.getTime() - 30 * 60_000;
  const canMarkVisit = now.getTime() >= session.startsAt.getTime() - STATUS_EARLY_LIMIT_MINUTES * 60_000;
  const active = people.filter((p) => p.active);
  const cancelled = people.filter((p) => !p.active);

  return (
    <>
      <PageTitle
        title={serviceName}
        subtitle={`${formatLocalDate(session.startsAt, tz)} · ${timeRange(session.startsAt, session.endsAt, tz)} · ${trainerName}`}
      />
      <div className="space-y-4">
        <Card>
          <div className="flex items-center justify-between">
            <span className="text-2xl font-semibold">
              {seatsTaken} <span className="text-base font-normal text-slate-500">/ {session.capacity} booked</span>
            </span>
            {session.cancelled ? (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-sm text-slate-600">Cancelled</span>
            ) : isFull ? (
              <span className="rounded-full bg-red-50 px-3 py-1 text-sm font-semibold text-red-700 ring-1 ring-red-200">Full – closed</span>
            ) : (
              <span className="text-sm font-medium text-teal-700">{session.capacity - seatsTaken} spots left</span>
            )}
          </div>
        </Card>

        {!session.cancelled && !isFull && !started && (
          <Card>
            <h2 className="mb-3 font-semibold">Add a member</h2>
            <AddMemberForm classSessionId={session.id} />
          </Card>
        )}

        <section>
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Booked ({active.length})</h2>
          {active.length === 0 ? (
            <EmptyState title="Nobody booked yet" />
          ) : (
            <ul className="space-y-2">
              {active.map((p) => (
                <li key={p.bookingId} className="rounded-xl bg-white p-3 ring-1 ring-slate-200">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/dashboard/customers/${p.customerId}`} className="font-medium underline-offset-2 hover:underline">
                      {p.name}
                    </Link>
                    <StatusBadge status={p.status} />
                    <NoShowFlag count={p.noShows} />
                  </div>
                  <div className="text-sm text-slate-500">{phoneDisplay(p.phone)}</div>
                  <StatusActions bookingId={p.bookingId} status={p.status} canMarkVisit={canMarkVisit} compact />
                </li>
              ))}
            </ul>
          )}
        </section>

        {cancelled.length > 0 && (
          <section>
            <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Cancelled ({cancelled.length})</h2>
            <ul className="divide-y divide-slate-100 rounded-xl bg-white text-sm ring-1 ring-slate-200">
              {cancelled.map((p) => (
                <li key={p.bookingId} className="flex items-center justify-between px-3 py-2">
                  <span>{p.name}</span>
                  {p.phone && (
                    <a href={`tel:${p.phone}`} className="text-teal-700 underline">
                      {phoneDisplay(p.phone)}
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {!session.cancelled && !started && (
          <Card>
            <h2 className="mb-3 font-semibold">Manage class</h2>
            <ClassAdmin id={session.id} capacity={session.capacity} seatsTaken={seatsTaken} />
          </Card>
        )}
      </div>
    </>
  );
}
