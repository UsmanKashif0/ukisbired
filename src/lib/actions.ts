/**
 * Shared wrapper for server actions: checks the login, runs the action, and
 * turns errors into friendly messages ({ ok: false, error }) instead of crashes.
 */
import "server-only";
import { z } from "zod";
import { requireAdmin } from "@/lib/auth/current";
import { isBookingError } from "@/lib/booking/errors";
import { isSettingsError } from "@/lib/settings/errors";

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

export type AdminContext = Awaited<ReturnType<typeof requireAdmin>>;

export async function runAction<T>(fn: (ctx: AdminContext) => Promise<T>): Promise<ActionResult<T>> {
  const ctx = await requireAdmin(); // redirects to /login if not logged in
  try {
    return { ok: true, data: await fn(ctx) };
  } catch (err) {
    if (isBookingError(err) || isSettingsError(err)) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: "Some of the details are missing or invalid" };
    console.error("Action failed:", err);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}
