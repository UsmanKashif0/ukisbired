/** The words staff see for each check-in warning (shared by the list and the result banner). */
import { dayLabel, pkr } from "@/lib/format";
import type { Warning } from "@/lib/members/checkins-shared";

export function warningText(
  warning: Warning,
  d: { coveredUntil: string | null; daysLeft: number; feeTotalPkr: number; dueSince: string | null },
): string | null {
  switch (warning) {
    case "expired":
      return `Membership EXPIRED on ${dayLabel(d.coveredUntil!)}${d.feeTotalPkr ? ` · collect ${pkr(d.feeTotalPkr)}` : ""}`;
    case "no_membership":
      return "No membership – record a payment to start one";
    case "overdue":
      return `Fee OVERDUE: ${pkr(d.feeTotalPkr)} since ${dayLabel(d.dueSince!)}`;
    case "due":
      return `Fee due: ${pkr(d.feeTotalPkr)}`;
    case "ending_soon":
      return d.daysLeft === 1 ? "Membership ends today" : `Membership ends in ${d.daysLeft} days`;
    default:
      return null;
  }
}
