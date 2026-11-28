/**
 * "Who is logged in?" for pages and server actions.
 *
 * EVERY staff page and EVERY server action must call requireAdmin(). It
 * returns the logged-in business, and all database queries then filter by
 * that business's id, so one client can never see another client's data.
 */
import "server-only";
import { cookies, headers } from "next/headers";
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

/** The visitor's IP address (Vercel sets x-forwarded-for). Used for rate limiting. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}
