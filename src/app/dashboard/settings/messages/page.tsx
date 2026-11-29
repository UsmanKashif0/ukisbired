/** SETTINGS › MESSAGES: how messages are sent, when reminders go out, and what they say. */
import { and, eq } from "drizzle-orm";
import { BackLink } from "@/components/back-link";
import { Card, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { messageTemplates, reminderRules } from "@/lib/db/schema";
import { DEFAULT_TEMPLATES } from "@/lib/messaging/default-templates";
import { MAX_REMINDERS, REMINDER_OPTIONS } from "@/lib/messaging/settings";
import { TEMPLATE_INFO, TEMPLATE_KEYS } from "@/lib/messaging/templates";
import { ModeForm, ReminderTimesForm, TemplateForm, VariableHelp } from "./message-forms";

export default async function MessageSettingsPage() {
  const { business } = await requireAdmin();
  const db = getDb();
  const [rules, templates] = await Promise.all([
    db.select().from(reminderRules).where(and(eq(reminderRules.businessId, business.id), eq(reminderRules.active, true))),
    db.select().from(messageTemplates).where(eq(messageTemplates.businessId, business.id)),
  ]);
  const providerName = (process.env.MESSAGE_PROVIDER || "console").toLowerCase();

  return (
    <>
      <BackLink href="/dashboard/settings" label="Settings" />
      <PageTitle title="Messages & reminders" />
      <div className="space-y-4">
        <Card>
          <h2 className="mb-3 font-semibold">How messages are sent</h2>
          <ModeForm mode={business.messagingMode} providerName={providerName === "console" ? "console (test only)" : providerName} />
        </Card>

        <Card>
          <h2 className="mb-1 font-semibold">When reminders go out</h2>
          <p className="mb-3 text-sm text-slate-500">
            Every booking also gets a confirmation message straight away (except walk-ins). Reminders are skipped if the booking is made too late
            for them.
          </p>
          <ReminderTimesForm current={rules.map((r) => r.minutesBefore).sort((a, b) => b - a)} options={[...REMINDER_OPTIONS].reverse()} max={MAX_REMINDERS} />
        </Card>

        <Card>
          <h2 className="mb-2 font-semibold">What the messages say</h2>
          {providerName === "whatsapp_cloud" && business.messagingMode === "automated" && (
            <p className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-900 ring-1 ring-sky-200">
              Automatic WhatsApp messages use your templates approved by Meta (WhatsApp requires this), not the texts below. The texts below are
              used for click-to-send. See docs/messaging-providers.md.
            </p>
          )}
          <VariableHelp />
          <div className="mt-4 space-y-6">
            {TEMPLATE_KEYS.map((key) => (
              <TemplateForm
                key={key}
                templateKey={key}
                label={TEMPLATE_INFO[key].label}
                help={TEMPLATE_INFO[key].help}
                body={templates.find((t) => t.key === key)?.body ?? DEFAULT_TEMPLATES[key]}
                businessName={business.name}
                businessPhone={business.phone ?? ""}
              />
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
