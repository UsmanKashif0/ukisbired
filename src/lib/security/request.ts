/** Information about the current web request (server only). */
import "server-only";
import { headers } from "next/headers";

/** The visitor's IP address (Vercel sets x-forwarded-for). Used for rate limiting. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}
