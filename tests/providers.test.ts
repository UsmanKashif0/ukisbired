/** Message providers (with fake network) and the WhatsApp webhook helpers. Pure – no database. */
import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { extractInboundTexts, isStopMessage, verifyMetaSignature } from "@/lib/messaging/inbound";
import { getProvider, providerName } from "@/lib/messaging/providers";
import { createTwilioSmsProvider } from "@/lib/messaging/providers/twilio-sms";
import { buildTemplatePayload, createWhatsAppCloudProvider, whatsappConfigFromEnv } from "@/lib/messaging/providers/whatsapp-cloud";
import { SAMPLE_VALUES } from "@/lib/messaging/templates";

const fakeFetch = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;

const WA_ENV = {
  WHATSAPP_TOKEN: "test-token",
  WHATSAPP_PHONE_NUMBER_ID: "1234567890",
  WHATSAPP_API_VERSION: "v27.0",
  WHATSAPP_TEMPLATE_REMINDER_SOON: "appointment_reminder",
};

describe("choosing a provider", () => {
  it("defaults to the console provider", () => {
    expect(providerName({})).toBe("console");
    expect(getProvider({}).channel).toBe("console");
  });
  it("explains missing credentials and unknown names", () => {
    expect(() => getProvider({ MESSAGE_PROVIDER: "whatsapp_cloud" })).toThrow(/WHATSAPP_TOKEN and WHATSAPP_PHONE_NUMBER_ID/);
    expect(() => getProvider({ MESSAGE_PROVIDER: "twilio_sms" })).toThrow(/TWILIO_ACCOUNT_SID/);
    expect(() => getProvider({ MESSAGE_PROVIDER: "pigeon" })).toThrow(/Unknown MESSAGE_PROVIDER/);
  });
  it("builds real providers when configured", () => {
    expect(getProvider({ MESSAGE_PROVIDER: "whatsapp_cloud", ...WA_ENV }).channel).toBe("whatsapp_api");
    expect(getProvider({ MESSAGE_PROVIDER: "twilio_sms", TWILIO_ACCOUNT_SID: "AC1", TWILIO_AUTH_TOKEN: "t", TWILIO_FROM: "+15550001" }).channel).toBe("sms");
  });
});

describe("WhatsApp Cloud API provider", () => {
  const config = whatsappConfigFromEnv(WA_ENV);
  const message = { to: "+923001234567", body: "ignored by WhatsApp", templateKey: "reminder_soon", values: SAMPLE_VALUES };

  it("sends the approved template with values in the configured order", async () => {
    const fetchImpl = fakeFetch(200, { messages: [{ id: "wamid.ABC" }] });
    const result = await createWhatsAppCloudProvider(config, fetchImpl).send(message);
    expect(result).toEqual({ ok: true, providerMessageId: "wamid.ABC" });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v27.0/1234567890/messages");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-token");
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({ messaging_product: "whatsapp", to: "923001234567", type: "template" });
    expect(body.template.name).toBe("appointment_reminder");
    expect(body.template.language).toEqual({ code: "en" });
    expect(body.template.components[0].parameters.map((p: { text: string }) => p.text)).toEqual([
      "Ayesha", "Personal Training", "Coach Ali", "Mon, 30 Nov", "4:30 PM", "Iron Fitness", "https://example.com/b/AbC123",
    ]);
  });

  it("reports Meta's error message", async () => {
    const fetchImpl = fakeFetch(400, { error: { message: "Template name does not exist", code: 132001 } });
    expect(await createWhatsAppCloudProvider(config, fetchImpl).send(message)).toEqual({
      ok: false,
      error: "WhatsApp: Template name does not exist (code 132001)",
    });
  });

  it("refuses (without calling Meta) when no template is set for that message type", async () => {
    const fetchImpl = fakeFetch(200, {});
    const result = await createWhatsAppCloudProvider(config, fetchImpl).send({ ...message, templateKey: "booking_received" });
    expect(result.ok).toBe(false);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("uses a dash for empty values (WhatsApp rejects empty parameters) and a custom order", () => {
    const custom = whatsappConfigFromEnv({ ...WA_ENV, WHATSAPP_TEMPLATE_PARAMS: "customer_name, business_phone, link" });
    const payload = buildTemplatePayload(custom, { ...message, values: { ...SAMPLE_VALUES, business_phone: "" } });
    expect(payload.template.components[0].parameters.map((p) => p.text)).toEqual(["Ayesha", "-", "https://example.com/b/AbC123"]);
    expect(() => whatsappConfigFromEnv({ ...WA_ENV, WHATSAPP_TEMPLATE_PARAMS: "customer_name,shoe_size" })).toThrow(/unknown names: shoe_size/);
  });
});

describe("Twilio SMS provider", () => {
  const config = { accountSid: "AC123", authToken: "secret", from: "GlowSalon" };
  it("posts the message text with basic auth", async () => {
    const fetchImpl = fakeFetch(201, { sid: "SM999" });
    const result = await createTwilioSmsProvider(config, fetchImpl).send({ to: "+923001234567", body: "Hello there" });
    expect(result).toEqual({ ok: true, providerMessageId: "SM999" });
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("AC123:secret").toString("base64")}`);
    expect(Object.fromEntries(init.body as URLSearchParams)).toEqual({ To: "+923001234567", From: "GlowSalon", Body: "Hello there" });
  });
  it("reports Twilio's error", async () => {
    const fetchImpl = fakeFetch(400, { message: "The 'To' number is not valid", code: 21211 });
    expect(await createTwilioSmsProvider(config, fetchImpl).send({ to: "+92300", body: "x" })).toEqual({
      ok: false,
      error: "SMS: The 'To' number is not valid (code 21211)",
    });
  });
});

describe("WhatsApp webhook helpers", () => {
  const secret = "app-secret-123";
  const sign = (body: string) => `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;

  it("accepts only correctly signed notifications", () => {
    const body = '{"entry":[]}';
    expect(verifyMetaSignature(body, sign(body), secret)).toBe(true);
    expect(verifyMetaSignature(body + " ", sign(body), secret)).toBe(false); // body changed
    expect(verifyMetaSignature(body, sign(body), "other-secret")).toBe(false);
    expect(verifyMetaSignature(body, null, secret)).toBe(false);
    expect(verifyMetaSignature(body, sign(body), undefined)).toBe(false); // not configured = closed
  });

  it("recognises STOP in English, Roman Urdu and Urdu – but only as the whole message", () => {
    for (const t of ["STOP", "stop", " Stop! ", "unsubscribe", "band karo", "Band", "بند", "بند کرو"]) expect(isStopMessage(t)).toBe(true);
    for (const t of ["don't stop", "stop sending me offers please", "ok", "bandar"]) expect(isStopMessage(t)).toBe(false);
  });

  it("extracts text messages from Meta's payload shape", () => {
    const payload = {
      entry: [
        {
          changes: [
            {
              value: {
                messages: [
                  { from: "923001234567", type: "text", text: { body: "STOP" } },
                  { from: "923001234568", type: "image" },
                ],
                statuses: [{ id: "wamid.x", status: "delivered" }],
              },
            },
          ],
        },
      ],
    };
    expect(extractInboundTexts(payload)).toEqual([{ from: "923001234567", text: "STOP" }]);
    expect(extractInboundTexts(null)).toEqual([]);
  });
});
