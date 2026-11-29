/**
 * A tiny signed "ticket" put in the public booking form when the page loads.
 *
 * It contains the time the page was shown, signed with APP_SECRET (HMAC).
 * When the form is submitted we check:
 *   - the signature is real (a bot can't invent its own ticket),
 *   - at least MIN_SECONDS passed (humans need time to fill a form; bots don't),
 *   - it isn't older than MAX_AGE (stops old tickets being re-used forever).
 */
import { createHmac, timingSafeEqual } from "node:crypto";

export const FORM_MIN_SECONDS = 3;
export const FORM_MAX_AGE_HOURS = 12;

const DEV_SECRET = "dev-only-insecure-secret-change-me";

/** The app's signing secret. Required on the live site. */
export function appSecret(): string {
  const secret = process.env.APP_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("APP_SECRET must be set (at least 16 characters) – see .env.example");
  }
  return DEV_SECRET;
}

function sign(value: string, secret: string) {
  return createHmac("sha256", secret).update(`form:${value}`).digest("base64url");
}

export function issueFormToken(now = new Date(), secret = appSecret()): string {
  const ts = String(now.getTime());
  return `${ts}.${sign(ts, secret)}`;
}

export type FormTokenCheck = { ok: true } | { ok: false; reason: "invalid" | "too_fast" | "expired" };

export function checkFormToken(token: unknown, now = new Date(), secret = appSecret()): FormTokenCheck {
  if (typeof token !== "string" || token.length > 200) return { ok: false, reason: "invalid" };
  const [ts, sig] = token.split(".");
  if (!ts || !sig || !/^\d+$/.test(ts)) return { ok: false, reason: "invalid" };
  const expected = Buffer.from(sign(ts, secret));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, reason: "invalid" };

  const ageMs = now.getTime() - Number(ts);
  if (ageMs < FORM_MIN_SECONDS * 1000) return { ok: false, reason: "too_fast" };
  if (ageMs > FORM_MAX_AGE_HOURS * 3600_000) return { ok: false, reason: "expired" };
  return { ok: true };
}
