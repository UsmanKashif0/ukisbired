/**
 * "Who is logged in?" for pages and server actions.
 *
 * EVERY staff page and EVERY server action must call requireAdmin(). It
 * returns the logged-in business, and all database queries then filter by
 * that business's id, so one client can never see another client's data.
 */
import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { getDb } from "@/lib/db/client";
import { deleteSession, findSession, type SessionInfo } from "./session";

export const SESSION_COOKIE = "session";

/** Reads the session once per request (React `cache` de-duplicates calls). */
export const getCurrentSession = cache(async (): Promise<SessionInfo | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  return findSession(getDb(), token);
});

/** Use at the top of every staff page / action. Sends visitors to /login if not logged in. */
export async function requireAdmin(): Promise<SessionInfo> {
  const session = await getCurrentSession();
  if (!session) redirect("/login");
  return session;
}

/**
 * For owner-only pages (Settings, Reports, Employees, Finance). An employee who
 * opens one (e.g. from an old link) is sent back to the Today screen.
 */
export async function requireOwner(): Promise<SessionInfo> {
  const session = await requireAdmin();
  if (session.admin.role !== "owner") redirect("/dashboard?owner_only=1");
  return session;
}

export const isOwner = (session: SessionInfo) => session.admin.role === "owner";

export async function setSessionCookie(token: string, expiresAt: Date) {
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, // JavaScript in the browser can't read it
    secure: process.env.NODE_ENV === "production", // HTTPS only on the live site
    sameSite: "lax", // not sent on form posts from other websites
    path: "/",
    expires: expiresAt,
  });
}

export async function endSession() {
  const store = await cookies();
  await deleteSession(getDb(), store.get(SESSION_COOKIE)?.value);
  store.delete(SESSION_COOKIE);
}

export { clientIp } from "@/lib/security/request";
