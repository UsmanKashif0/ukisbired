/**
 * /api/webhooks/whatsapp – Meta (WhatsApp Cloud API) calls this.
 *
 *  GET  – one-time check when you register the webhook in Meta's dashboard.
 *         Meta sends hub.verify_token; it must equal WHATSAPP_VERIFY_TOKEN.
 *  POST – incoming messages. Signed by Meta (X-Hub-Signature-256) with
 *         WHATSAPP_APP_SECRET; unsigned/forged requests are refused.
 *         A customer replying STOP is opted out of all messages.
 */
import { connection } from "next/server";
import { getDb } from "@/lib/db/client";
import { handleWhatsAppWebhook, verifyMetaSignature } from "@/lib/messaging/inbound";

export async function GET(request: Request) {
  await connection();
  const url = new URL(request.url);
  const expected = process.env.WHATSAPP_VERIFY_TOKEN;
  if (expected && url.searchParams.get("hub.mode") === "subscribe" && url.searchParams.get("hub.verify_token") === expected) {
    return new Response(url.searchParams.get("hub.challenge") ?? "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function POST(request: Request) {
  await connection();
  const raw = await request.text();
  if (!verifyMetaSignature(raw, request.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_SECRET)) {
    return new Response("Invalid signature", { status: 401 });
  }
  try {
    const result = await handleWhatsAppWebhook(getDb(), JSON.parse(raw));
    return Response.json({ ok: true, ...result });
  } catch (err) {
    console.error("WhatsApp webhook failed:", err);
    // Still answer 200 so Meta doesn't retry a message we can't process.
    return Response.json({ ok: false });
  }
}
