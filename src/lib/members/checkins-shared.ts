/**
 * Check-in warnings – pure (no database), so the browser can use them too.
 */
import type { FeeStatus, MemberStatus } from "./status";

/** The most important thing to tell staff the moment a member arrives. */
export type Warning = "expired" | "no_membership" | "overdue" | "due" | "ending_soon" | null;

export function checkInWarning(status: MemberStatus, fee: FeeStatus): Warning {
  if (status.state === "expired") return "expired";
  if (status.state === "none") return "no_membership";
  if (fee.state === "overdue") return "overdue";
  if (fee.state === "due") return "due";
  if (status.state === "ending_soon") return "ending_soon";
  return null;
}

/** Red = collect money / sort out membership; amber = a heads-up. */
export const WARNING_TONE: Record<Exclude<Warning, null>, "red" | "amber"> = {
  expired: "red",
  no_membership: "red",
  overdue: "red",
  due: "amber",
  ending_soon: "amber",
};
