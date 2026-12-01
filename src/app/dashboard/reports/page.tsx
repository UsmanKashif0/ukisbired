/**
 * REPORTS: the numbers that prove the product works –
 * confirmation, cancellation and no-show rates, and slots recovered.
 */
import Link from "next/link";
import { Card, PageTitle } from "@/components/ui";
import { requireOwner } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { pkr } from "@/lib/format";
import { RANGE_PRESETS, getReport, rangeFor, type PeriodTotals, type RangePreset } from "@/lib/reports/report";
import { localToUtc } from "@/lib/time";
import { BookingsChart, type ChartBucket } from "./bookings-chart";

const pct = (r: number | null) => (r === null ? "–" : `${Math.round(r * 100)}%`);

/** "▼ 5 pts vs previous period" – green when the change is good, red when bad. */
function Delta({ now, before, upIsGood }: { now: number | null; before: number | null; upIsGood: boolean }) {
  if (now === null || before === null) return <span className="text-xs text-slate-400">No earlier data to compare</span>;
  const diff = Math.round((now - before) * 100);
  if (diff === 0) return <span className="text-xs text-slate-500">Same as previous period</span>;
  const good = diff > 0 === upIsGood;
  return (
    <span className={`text-xs font-medium ${good ? "text-emerald-700" : "text-red-700"}`}>
      {diff > 0 ? "▲" : "▼"} {Math.abs(diff)} pts vs previous period ({pct(before)}) · {good ? "better" : "worse"}
    </span>
  );
}

function StatTile(props: { label: string; value: string; detail: string; delta: React.ReactNode }) {
  return (
    <div className="rounded-xl bg-white p-4 ring-1 ring-slate-200">
      <div className="text-sm text-slate-500">{props.label}</div>
      <div className="mt-1 text-3xl font-semibold text-slate-900">{props.value}</div>
      <div className="text-xs text-slate-500">{props.detail}</div>
      <div className="mt-1">{props.delta}</div>
    </div>
  );
}

export default async function ReportsPage({ searchParams }: PageProps<"/dashboard/reports">) {
  const { business } = await requireOwner();
  const params = await searchParams;
  const preset = (RANGE_PRESETS.some((p) => p.key === params.range) ? params.range : "30d") as RangePreset;
  const tz = business.timezone;
  const { from, to } = rangeFor(preset, tz);
  const report = await getReport(getDb(), business, from, to);
  const t: PeriodTotals = report.totals;
  const p: PeriodTotals = report.previous;

  const fmt = (d: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(localToUtc(d, 720, tz));
  const chartData: ChartBucket[] = report.buckets.map((b) => ({
    key: b.date,
    label: report.weekly ? `Week of ${fmt(b.date, { day: "numeric", month: "short" })}` : fmt(b.date, { weekday: "short", day: "numeric", month: "short" }),
    short: fmt(b.date, { day: "numeric", month: "short" }),
    bookings: b.bookings,
    cancelled: b.cancelled,
    noShows: b.noShows,
  }));
  const sources = [
    { label: "Online booking page", value: report.bySource.online },
    { label: "Phone", value: report.bySource.phone },
    { label: "Walk-in", value: report.bySource.walk_in },
  ].sort((a, b) => b.value - a.value);
  const sourceMax = Math.max(1, ...sources.map((s) => s.value));

  return (
    <>
      <PageTitle title="Reports" subtitle={`${fmt(from, { day: "numeric", month: "short" })} – ${fmt(to, { day: "numeric", month: "short", year: "numeric" })}`} />

      {/* Date range: one row, above everything it controls */}
      <div className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1">
        {RANGE_PRESETS.map((r) => (
          <Link
            key={r.key}
            href={`/dashboard/reports?range=${r.key}`}
            aria-current={r.key === preset ? "true" : undefined}
            className={`shrink-0 rounded-full px-3 py-1.5 text-sm font-medium ring-1 ${
              r.key === preset ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300"
            }`}
          >
            {r.label}
          </Link>
        ))}
      </div>

      <div className="space-y-4">
        {/* Hero figure – the selling point */}
        <Card>
          <div className="text-sm text-slate-500">Slots recovered</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-3">
            <span className="text-5xl font-semibold text-slate-900">{t.recovered}</span>
            {t.recoveredValuePkr > 0 && <span className="text-xl font-medium text-slate-700">≈ {pkr(t.recoveredValuePkr)}</span>}
          </div>
          <p className="mt-1 text-sm text-slate-600">
            {t.cancelledInAdvance > 0
              ? `${t.recovered} of ${t.cancelledInAdvance} slots cancelled in advance were rebooked by someone else.`
              : "No slots were cancelled in advance in this period."}
          </p>
        </Card>

        {/* The three rates */}
        <div className="grid gap-3 sm:grid-cols-3">
          <StatTile
            label="Confirmation rate"
            value={pct(t.confirmationRate)}
            detail={`${t.confirmed} of ${t.confirmable} bookings confirmed`}
            delta={<Delta now={t.confirmationRate} before={p.confirmationRate} upIsGood />}
          />
          <StatTile
            label="Cancellation rate"
            value={pct(t.cancellationRate)}
            detail={`${t.cancelled} of ${t.bookings} bookings cancelled`}
            delta={<Delta now={t.cancellationRate} before={p.cancellationRate} upIsGood={false} />}
          />
          <StatTile
            label="No-show rate"
            value={pct(t.noShowRate)}
            detail={`${t.noShows} of ${t.visitsDue} visits were no-shows`}
            delta={<Delta now={t.noShowRate} before={p.noShowRate} upIsGood={false} />}
          />
        </div>

        {t.unmarked > 0 && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 ring-1 ring-amber-200">
            ⚠ {t.unmarked} past booking{t.unmarked === 1 ? " was" : "s were"} never marked as arrived or no-show, so {t.unmarked === 1 ? "it isn't" : "they aren't"} counted
            in the no-show rate. Mark them on the Today screen for accurate numbers.
          </p>
        )}

        {/* Bookings over time */}
        <Card>
          <h2 className="font-semibold">Bookings per {report.weekly ? "week" : "day"}</h2>
          <p className="mb-3 text-sm text-slate-500">
            {t.bookings - t.cancelled} bookings kept · {t.bookings} made in total
          </p>
          <BookingsChart data={chartData} />
          <details className="mt-3 text-sm">
            <summary className="min-h-11 cursor-pointer pt-2 font-medium text-teal-700">Show as a table</summary>
            <table className="mt-2 w-full text-left tabular-nums">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-1 font-medium">{report.weekly ? "Week of" : "Day"}</th>
                  <th className="py-1 text-right font-medium">Bookings</th>
                  <th className="py-1 text-right font-medium">Cancelled</th>
                  <th className="py-1 text-right font-medium">No-shows</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {chartData.map((d) => (
                  <tr key={d.key}>
                    <td className="py-1">{d.label}</td>
                    <td className="py-1 text-right">{d.bookings}</td>
                    <td className="py-1 text-right">{d.cancelled}</td>
                    <td className="py-1 text-right">{d.noShows}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </Card>

        {/* Where bookings come from – ranked bars, one hue */}
        <Card>
          <h2 className="mb-3 font-semibold">Where bookings come from</h2>
          <ul className="space-y-3">
            {sources.map((s) => (
              <li key={s.label}>
                <div className="flex justify-between text-sm">
                  <span className="text-slate-700">{s.label}</span>
                  <span className="font-medium text-slate-900 tabular-nums">
                    {s.value} <span className="font-normal text-slate-500">({t.bookings ? Math.round((s.value / t.bookings) * 100) : 0}%)</span>
                  </span>
                </div>
                <div className="mt-1 h-2 rounded-full bg-slate-100">
                  <div className="h-2 rounded-full" style={{ width: `${(s.value / sourceMax) * 100}%`, backgroundColor: "#0d9488" }} />
                </div>
              </li>
            ))}
          </ul>
        </Card>

        {/* Staff */}
        {report.byStaff.length > 0 && (
          <Card>
            <h2 className="mb-2 font-semibold">By staff member</h2>
            <table className="w-full text-left text-sm tabular-nums">
              <thead className="text-xs text-slate-500">
                <tr>
                  <th className="py-1 font-medium">Staff</th>
                  <th className="py-1 text-right font-medium">Bookings</th>
                  <th className="py-1 text-right font-medium">No-shows</th>
                  <th className="py-1 text-right font-medium">No-show rate</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.byStaff.map((s) => (
                  <tr key={s.name}>
                    <td className="py-1.5">{s.name}</td>
                    <td className="py-1.5 text-right">{s.bookings}</td>
                    <td className="py-1.5 text-right">{s.noShows}</td>
                    <td className="py-1.5 text-right">{pct(s.visitsDue ? s.noShows / s.visitsDue : null)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        <Card>
          <dl className="grid grid-cols-2 gap-y-1 text-sm">
            <dt className="text-slate-500">Visits completed</dt>
            <dd className="text-right font-medium tabular-nums">{t.attended}</dd>
            <dt className="text-slate-500">Messages sent</dt>
            <dd className="text-right font-medium tabular-nums">{t.messagesSent}</dd>
            <dt className="text-slate-500">Bookings (previous period)</dt>
            <dd className="text-right font-medium tabular-nums">{p.bookings}</dd>
          </dl>
        </Card>

        <details className="rounded-xl bg-white p-4 text-sm text-slate-600 ring-1 ring-slate-200">
          <summary className="cursor-pointer font-medium text-slate-800">How these numbers are calculated</summary>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Every booking whose appointment time falls in the chosen period counts, including cancelled ones.</li>
            <li><strong>Confirmation rate</strong>: bookings confirmed by the customer (or staff) ÷ all bookings, not counting walk-ins.</li>
            <li><strong>Cancellation rate</strong>: cancelled bookings ÷ all bookings.</li>
            <li><strong>No-show rate</strong>: no-shows ÷ visits that were due and marked (arrived, completed or no-show).</li>
            <li><strong>Slots recovered</strong>: bookings that took a time someone else had cancelled in advance. The rupee value adds up the prices of those services.</li>
            <li>Arrows compare with the previous period of the same length.</li>
          </ul>
        </details>
      </div>
    </>
  );
}
