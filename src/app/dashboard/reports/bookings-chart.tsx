"use client";
/**
 * Column chart: bookings per day (or per week). One series, so no legend –
 * the heading says what's plotted. Each column shows a tooltip on hover,
 * tap or keyboard focus; the same numbers are in the table below the chart.
 */
import { useState } from "react";

export interface ChartBucket {
  key: string;
  label: string; // "Wed 2 Dec" or "Week of 30 Nov"
  short: string; // axis label, e.g. "2 Dec"
  bookings: number;
  cancelled: number;
  noShows: number;
}

const BAR = "#0d9488"; // teal-600 – validated: lightness, chroma and 3:1 contrast on white
const CHART_HEIGHT = 160;

/** A clean top value for the axis: 1, 2, 5, 10, 20, 50… */
function niceMax(n: number) {
  if (n <= 4) return Math.max(1, n);
  const pow = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 5, 10].map((m) => m * pow).find((v) => v >= n) ?? n;
}

export function BookingsChart({ data }: { data: ChartBucket[] }) {
  const [active, setActive] = useState<string | null>(null);
  const max = niceMax(Math.max(0, ...data.map((d) => d.bookings)));
  const ticks = [max, max / 2, 0].map((t) => Math.round(t));
  // Show at most ~6 x-axis labels so they never collide.
  const every = Math.ceil(data.length / 6);
  const activeBucket = data.find((d) => d.key === active);

  return (
    <div className="relative">
      <div className="flex gap-2">
        {/* y-axis ticks */}
        <div className="flex flex-col justify-between text-right text-[11px] text-slate-500 tabular-nums" style={{ height: CHART_HEIGHT }}>
          {ticks.map((t, i) => (
            <span key={i} className="-translate-y-1/2 first:translate-y-0 last:translate-y-0">
              {t.toLocaleString("en-PK")}
            </span>
          ))}
        </div>

        <div className="relative min-w-0 flex-1">
          {/* hairline gridlines */}
          <div className="pointer-events-none absolute inset-x-0 top-0 border-t border-slate-200" />
          <div className="pointer-events-none absolute inset-x-0 border-t border-slate-200" style={{ top: CHART_HEIGHT / 2 }} />
          <div className="pointer-events-none absolute inset-x-0 border-t border-slate-300" style={{ top: CHART_HEIGHT }} />

          <div className="relative flex items-end gap-[2px]" style={{ height: CHART_HEIGHT }} onMouseLeave={() => setActive(null)}>
            {data.map((d) => {
              const h = max ? (d.bookings / max) * CHART_HEIGHT : 0;
              const isActive = active === d.key;
              return (
                <button
                  key={d.key}
                  type="button"
                  aria-label={`${d.label}: ${d.bookings} bookings, ${d.cancelled} cancelled, ${d.noShows} no-shows`}
                  onMouseEnter={() => setActive(d.key)}
                  onFocus={() => setActive(d.key)}
                  onBlur={() => setActive(null)}
                  // On phones a tap fires "hover" then "click", so click must SHOW (not toggle).
                  onClick={() => setActive(d.key)}
                  // The whole column slot is the hit target, not just the painted bar.
                  className="flex h-full min-w-0 flex-1 items-end justify-center focus:outline-none"
                >
                  <span
                    className="block w-full max-w-6 rounded-t transition-opacity"
                    style={{ height: Math.max(h, d.bookings > 0 ? 2 : 0), backgroundColor: BAR, opacity: active && !isActive ? 0.45 : 1 }}
                  />
                </button>
              );
            })}
          </div>

          {/* x-axis labels */}
          <div className="mt-1 flex gap-[2px] text-[11px] text-slate-500">
            {data.map((d, i) => (
              <span key={d.key} className="min-w-0 flex-1 overflow-visible text-center whitespace-nowrap">
                {i % every === 0 ? d.short : ""}
              </span>
            ))}
          </div>
        </div>
      </div>

      {/* tooltip: value first, label second */}
      <div aria-live="polite" className="mt-3 min-h-12 rounded-lg bg-slate-50 px-3 py-2 text-sm ring-1 ring-slate-200">
        {activeBucket ? (
          <>
            <span className="font-semibold text-slate-900">{activeBucket.bookings} bookings</span>
            <span className="text-slate-500"> · {activeBucket.label}</span>
            <div className="text-xs text-slate-500">
              {activeBucket.cancelled} cancelled · {activeBucket.noShows} no-show{activeBucket.noShows === 1 ? "" : "s"}
            </div>
          </>
        ) : (
          <span className="text-slate-500">Tap or hover over a column to see its numbers.</span>
        )}
      </div>
    </div>
  );
}
