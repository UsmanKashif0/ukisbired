/**
 * CHECK IN: search by phone or name, tap "Check in". Expired or overdue
 * members get a red warning (they're still checked in – staff decide).
 * Below: everyone who's come in today, with Undo for mistakes.
 */
import { EmptyState, PageTitle, buttonClass, inputClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { formatLocalTime } from "@/lib/time";
import { searchForCheckIn, todaysCheckIns } from "@/lib/members/checkins";
import { CheckInResults, TodayList } from "./checkin-client";
import { warningText } from "./warning-text";

export default async function CheckInPage({ searchParams }: PageProps<"/dashboard/checkin">) {
  const { business } = await requireAdmin();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.slice(0, 50).trim() : "";
  const db = getDb();
  const tz = business.timezone;
  const [results, today] = await Promise.all([searchForCheckIn(db, business, q), todaysCheckIns(db, business)]);

  return (
    <>
      <PageTitle title="Check in" subtitle={`${today.length} checked in today`} />

      {/* A normal GET form: works even before JavaScript loads. */}
      <form action="/dashboard/checkin" className="mb-4 flex gap-2">
        <input
          name="q"
          type="search"
          inputMode="search"
          defaultValue={q}
          autoFocus
          placeholder="Phone or name, e.g. 0300 123"
          aria-label="Find member"
          className={`${inputClass} text-lg`}
        />
        <button type="submit" className={buttonClass("primary", "shrink-0")}>
          Find
        </button>
      </form>

      {q.length >= 2 && results.length === 0 && (
        <EmptyState title="No member found">Check the number, or add them on Customers › + Add member.</EmptyState>
      )}
      {q.length === 1 && <p className="mb-4 text-sm text-slate-500">Type at least 2 letters or 3 digits.</p>}

      {results.length > 0 && (
        <CheckInResults
          results={results.map((r) => ({
            id: r.id,
            name: r.name,
            phone: r.phone,
            warning: r.warning,
            warningText: warningText(r.warning, {
              coveredUntil: r.status.coveredUntil,
              daysLeft: r.status.daysLeft,
              feeTotalPkr: r.fee.totalPkr,
              dueSince: r.fee.dueSince,
            }),
            planName: r.status.current?.planName ?? null,
            checkedInAt: r.checkedInToday ? formatLocalTime(r.checkedInToday.checkedInAt, tz) : null,
          }))}
        />
      )}

      <section className="mt-6">
        <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Today ({today.length})</h2>
        {today.length === 0 ? (
          <p className="text-sm text-slate-500">Nobody has checked in yet today.</p>
        ) : (
          <TodayList
            rows={today.map(({ checkIn: c, name }) => ({
              id: c.id,
              memberId: c.customerId,
              name,
              time: formatLocalTime(c.checkedInAt, tz),
              // What was wrong when they came in (saved at check-in time).
              flag:
                c.memberState === "expired"
                  ? "expired"
                  : c.memberState === "none"
                    ? "no membership"
                    : c.feeState === "overdue"
                      ? "fee overdue"
                      : null,
            }))}
          />
        )}
      </section>
    </>
  );
}
