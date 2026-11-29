/**
 * Twilio SMS provider. Sends the business's editable message text as an SMS.
 *
 * Settings (environment variables):
 *   TWILIO_ACCOUNT_SID   e.g. ACxxxxxxxx
 *   TWILIO_AUTH_TOKEN    SECRET
 *   TWILIO_FROM          sending number, or an approved alphanumeric sender ID
 *
 * Note for Pakistan: international providers like Twilio are usually much
 * more expensive than local PTA-registered SMS companies, and mobile networks
 * may replace your sender name. See docs/messaging-providers.md.
 */
import type { MessageProvider, SendResult } from "./index";

export interface TwilioConfig {
  accountSid: string;
  authToken: string;
  from: string;
}

export function twilioConfigFromEnv(env: Record<string, string | undefined> = process.env): TwilioConfig {
  const missing = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN", "TWILIO_FROM"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`Twilio provider needs ${missing.join(", ")} – see docs/messaging-providers.md`);
  return { accountSid: env.TWILIO_ACCOUNT_SID!, authToken: env.TWILIO_AUTH_TOKEN!, from: env.TWILIO_FROM! };
}

export function createTwilioSmsProvider(config: TwilioConfig, fetchImpl: typeof fetch = fetch): MessageProvider {
  return {
    channel: "sms",
    async send({ to, body }): Promise<SendResult> {
      const res = await fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${config.accountSid}/Messages.json`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${Buffer.from(`${config.accountSid}:${config.authToken}`).toString("base64")}`,
          "Content-Type": "application/x-www-form-urlencoded",
        },
        body: new URLSearchParams({ To: to, From: config.from, Body: body }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
      if (res.ok && data.sid) return { ok: true, providerMessageId: data.sid };
      return { ok: false, error: `SMS: ${data.message ?? `HTTP ${res.status}`}${data.code ? ` (code ${data.code})` : ""}` };
    },
  };
}
