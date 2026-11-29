/**
 * WhatsApp Cloud API (Meta) provider.
 *
 * IMPORTANT – how WhatsApp works for businesses:
 * A business may only START a conversation (which reminders do) with a
 * TEMPLATE that Meta has approved in advance. Free text is refused outside the
 * 24-hour window after the customer last wrote to you. So this provider does
 * NOT send your editable text from Settings; it sends your approved Meta
 * templates and fills in their {{1}}, {{2}}… placeholders.
 *
 * Settings (environment variables – see docs/messaging-providers.md):
 *   WHATSAPP_TOKEN            permanent access token (System User)  – SECRET
 *   WHATSAPP_PHONE_NUMBER_ID  the sending number's ID from Meta
 *   WHATSAPP_API_VERSION      Graph API version, e.g. v27.0 (check Meta's changelog)
 *   WHATSAPP_TEMPLATE_LANGUAGE  e.g. "en" (must match the approved template)
 *   WHATSAPP_TEMPLATE_BOOKING_RECEIVED / _REMINDER_DAY_BEFORE / _REMINDER_SOON
 *                              names of your approved templates for each message type
 *   WHATSAPP_TEMPLATE_PARAMS  which values fill {{1}}, {{2}}… in order
 *                              (default: customer_name,service,staff,date,time,business_name,link)
 */
import { TEMPLATE_VARIABLES, type TemplateValues, type TemplateVariable } from "../templates";
import type { MessageProvider, OutgoingMessage, SendResult } from "./index";

const DEFAULT_PARAMS = "customer_name,service,staff,date,time,business_name,link";

export interface WhatsAppConfig {
  token: string;
  phoneNumberId: string;
  apiVersion: string;
  language: string;
  templates: Record<string, string | undefined>;
  params: TemplateVariable[];
}

export function whatsappConfigFromEnv(env: Record<string, string | undefined> = process.env): WhatsAppConfig {
  const missing = ["WHATSAPP_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"].filter((k) => !env[k]);
  if (missing.length) throw new Error(`WhatsApp provider needs ${missing.join(" and ")} – see docs/messaging-providers.md`);
  const params = (env.WHATSAPP_TEMPLATE_PARAMS || DEFAULT_PARAMS).split(",").map((p) => p.trim()) as TemplateVariable[];
  const unknown = params.filter((p) => !(TEMPLATE_VARIABLES as readonly string[]).includes(p));
  if (unknown.length) throw new Error(`WHATSAPP_TEMPLATE_PARAMS has unknown names: ${unknown.join(", ")}`);
  return {
    token: env.WHATSAPP_TOKEN!,
    phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID!,
    apiVersion: env.WHATSAPP_API_VERSION || "v27.0",
    language: env.WHATSAPP_TEMPLATE_LANGUAGE || "en",
    templates: {
      booking_received: env.WHATSAPP_TEMPLATE_BOOKING_RECEIVED,
      reminder_day_before: env.WHATSAPP_TEMPLATE_REMINDER_DAY_BEFORE,
      reminder_soon: env.WHATSAPP_TEMPLATE_REMINDER_SOON,
    },
    params,
  };
}

/** The exact JSON Meta expects for a template message. */
export function buildTemplatePayload(config: WhatsAppConfig, message: OutgoingMessage) {
  const templateName = message.templateKey ? config.templates[message.templateKey] : undefined;
  if (!templateName) {
    throw new Error(`No approved WhatsApp template set for "${message.templateKey ?? "unknown"}" messages`);
  }
  const values = (message.values ?? {}) as Partial<TemplateValues>;
  return {
    messaging_product: "whatsapp",
    to: message.to.replace(/^\+/, ""), // Meta wants digits only: 923001234567
    type: "template",
    template: {
      name: templateName,
      language: { code: config.language },
      components: [
        {
          type: "body",
          // WhatsApp refuses empty parameters, so use a dash for missing values.
          parameters: config.params.map((name) => ({ type: "text", text: values[name] || "-" })),
        },
      ],
    },
  };
}

export function createWhatsAppCloudProvider(config: WhatsAppConfig, fetchImpl: typeof fetch = fetch): MessageProvider {
  return {
    channel: "whatsapp_api",
    async send(message): Promise<SendResult> {
      let payload;
      try {
        payload = buildTemplatePayload(config, message);
      } catch (err) {
        return { ok: false, error: (err as Error).message };
      }
      const res = await fetchImpl(`https://graph.facebook.com/${config.apiVersion}/${config.phoneNumberId}/messages`, {
        method: "POST",
        headers: { Authorization: `Bearer ${config.token}`, "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(15_000),
      });
      const data = (await res.json().catch(() => ({}))) as {
        messages?: { id: string }[];
        error?: { message?: string; code?: number };
      };
      if (res.ok && data.messages?.[0]?.id) return { ok: true, providerMessageId: data.messages[0].id };
      const detail = data.error?.message ?? `HTTP ${res.status}`;
      return { ok: false, error: `WhatsApp: ${detail}${data.error?.code ? ` (code ${data.error.code})` : ""}` };
    },
  };
}
