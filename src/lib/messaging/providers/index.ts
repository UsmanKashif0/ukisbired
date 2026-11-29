/**
 * MESSAGE PROVIDERS – one interface, several implementations.
 *
 * The rest of the app only ever calls `provider.send({ to, body })`, so a
 * WhatsApp Business API or SMS gateway can be plugged in later without
 * touching the reminder logic. Which one is used comes from the environment
 * variable MESSAGE_PROVIDER (no provider is hard-coded):
 *
 *   console   (default) – prints messages to the server log. For testing.
 *   (more providers are added in Milestone 9, with credentials in env vars)
 *
 * Note: businesses in "click-to-send" mode don't use a provider at all –
 * staff send each message from their own WhatsApp.
 */

export interface OutgoingMessage {
  /** "+923001234567" */
  to: string;
  body: string;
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

export function getProvider(): MessageProvider {
  const name = (process.env.MESSAGE_PROVIDER || "console").toLowerCase();
  switch (name) {
    case "console":
      return consoleProvider;
    default:
      throw new Error(`Unknown MESSAGE_PROVIDER "${name}". Use "console" (more providers come later).`);
  }
}
