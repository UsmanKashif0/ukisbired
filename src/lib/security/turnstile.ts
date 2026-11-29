/**
 * OPTIONAL extra bot check: Cloudflare Turnstile (free, privacy-friendly,
 * usually invisible to real people).
 *
 * It's switched on only when both keys are set in the environment:
 *   NEXT_PUBLIC_TURNSTILE_SITE_KEY   (shown in the page)
 *   TURNSTILE_SECRET_KEY             (secret, server only)
 * Without them, the honeypot + timing ticket + rate limits still protect the form.
 */

export const turnstileSiteKey = () => process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY || "";
export const isTurnstileEnabled = () => Boolean(turnstileSiteKey() && process.env.TURNSTILE_SECRET_KEY);

const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** Asks Cloudflare whether the token from the widget is genuine. */
export async function verifyTurnstile(
  token: string | undefined,
  ip: string,
  fetchImpl: typeof fetch = fetch,
): Promise<boolean> {
  if (!isTurnstileEnabled()) return true; // not configured: nothing to check
  if (!token) return false;
  try {
    const res = await fetchImpl(VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: process.env.TURNSTILE_SECRET_KEY!, response: token, remoteip: ip }),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch (err) {
    // If Cloudflare is unreachable we fail closed (refuse) – the customer can retry or call.
    console.error("Turnstile check failed:", err);
    return false;
  }
}
