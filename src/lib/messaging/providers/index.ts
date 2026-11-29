/**
 * MESSAGE PROVIDERS – one interface, several implementations.
 *
 * The rest of the app only ever calls `provider.send(message)`, so providers
 * can be swapped without touching the reminder logic. Which one is used comes
 * from the environment variable MESSAGE_PROVIDER (nothing is hard-coded):
 *
 *   console         (default) prints messages to the server log – for testing
 *   whatsapp_cloud  Meta's WhatsApp Cloud API, using pre-approved templates
 *   twilio_sms      SMS through Twilio
 *
 * Credentials always come from environment variables, never from the code.
 * Adding another provider (e.g. a local Pakistani SMS company) = one new file
 * implementing `send`, plus one line in getProvider() below.
 *
 * Businesses in "click-to-send" mode don't use a provider at all.
 */
import type { TemplateValues } from "../templates";
import { createTwilioSmsProvider, twilioConfigFromEnv } from "./twilio-sms";
import { createWhatsAppCloudProvider, whatsappConfigFromEnv } from "./whatsapp-cloud";

export interface OutgoingMessage {
  /** "+923001234567" */
  to: string;
  /** The finished text (used by SMS and the console provider). */
  body: string;
  /** Message type, e.g. "reminder_soon" (WhatsApp picks the matching approved template). */
  templateKey?: string;
  /** Filled-in values, for providers that send templates with parameters. */
  values?: TemplateValues;
}

export type SendResult = { ok: true; providerMessageId?: string } | { ok: false; error: string };

export interface MessageProvider {
  /** Stored in the message log. */
  channel: "console" | "whatsapp_api" | "sms";
  send(message: OutgoingMessage): Promise<SendResult>;
}

/** Test provider: "sends" by printing to the server log. */
export const consoleProvider: MessageProvider = {
  channel: "console",
  async send({ to, body }) {
    console.log(`[console provider] → ${to}\n${body}\n`);
    return { ok: true, providerMessageId: `console-${Date.now()}` };
  },
};

export const PROVIDER_NAMES = ["console", "whatsapp_cloud", "twilio_sms"] as const;

export function providerName(env: Record<string, string | undefined> = process.env) {
  return (env.MESSAGE_PROVIDER || "console").toLowerCase();
}

export function getProvider(env: Record<string, string | undefined> = process.env): MessageProvider {
  const name = providerName(env);
  switch (name) {
    case "console":
      return consoleProvider;
    case "whatsapp_cloud":
      return createWhatsAppCloudProvider(whatsappConfigFromEnv(env));
    case "twilio_sms":
      return createTwilioSmsProvider(twilioConfigFromEnv(env));
    default:
      throw new Error(`Unknown MESSAGE_PROVIDER "${name}". Use one of: ${PROVIDER_NAMES.join(", ")}.`);
  }
}
