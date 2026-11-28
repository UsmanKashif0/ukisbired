/** "‹ Yesterday | Today | Tomorrow ›" style navigation using ?date=YYYY-MM-DD links. */
import Link from "next/link";
import { addDays, type LocalDate } from "@/lib/time";
import { buttonClass } from "./ui";

export function DateNav({
  basePath,
  date,
  today,
  step = 1,
  extraQuery = "",
}: {
  basePath: string;
  date: LocalDate;
  today: LocalDate;
  step?: number;
  extraQuery?: string;
}) {
  const href = (d: LocalDate) => `${basePath}?date=${d}${extraQuery}`;
  const label = step === 7 ? "week" : "day";
  return (
    <div className="mb-4 flex items-center gap-2">
      <Link href={href(addDays(date, -step))} aria-label={`Previous ${label}`} className={buttonClass("secondary", "px-3")}>
        ‹
      </Link>
      <Link href={href(today)} className={buttonClass(date === today ? "primary" : "secondary", "flex-1")}>
        {step === 7 ? "This week" : "Today"}
      </Link>
      <Link href={href(addDays(date, step))} aria-label={`Next ${label}`} className={buttonClass("secondary", "px-3")}>
        ›
      </Link>
    </div>
  );
}

/** Reads ?date= safely, falling back to today. */
export function parseDateParam(value: string | string[] | undefined, fallback: LocalDate): LocalDate {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))
    ? value
    : fallback;
}
