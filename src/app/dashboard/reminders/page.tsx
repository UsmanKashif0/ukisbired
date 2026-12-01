/**
 * MESSAGES / REMINDERS screen.
 * - Click-to-send mode: the list of messages to send now, one tap each.
 * - Automatic mode: messages go out by themselves; problems show up here.
 * Also shows what's coming up and what was sent recently.
 */
import Link from "next/link";
import { EmptyState, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { listStaffMessages, type StaffMessageRow } from "@/lib/messaging/click-to-send";
import { dateAndTime } from "@/lib/format";
import { describeMinutes } from "@/lib/booking/rules";
import { formatLocalTime } from "@/lib/time";
import { MessageButtons } from "./message-buttons";

function kindLabel(m: Pick<StaffMessageRow, "kind" | "minutesBefore">) {
  if (m.kind === "booking_received") return "Booking confirmation";
  return m.minutesBefore ? `Reminder · ${describeMinutes(m.minutesBefore)} before` : "Reminder";
}

const CHANNEL_LABEL: Record<string, string> = {
  whatsapp_click: "WhatsApp (tapped)",
  whatsapp_api: "WhatsApp (automatic)",
  sms: "SMS",
  console: "Test (console)",
};

export default async function RemindersPage() {
  const { business, admin } = await requireAdmin();
  const tz = business.timezone;
  const automated = business.messagingMode === "automated";
  const { due, problems, upcoming, sent } = await listStaffMessages(getDb(), business.id);

  const card = (m: StaffMessageRow, showError = false) => (
    <li key={m.id} className="rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <div className="flex items-start justify-between gap-2">
        <div>
          <Link href={`/dashboard/bookings/${m.bookingId}`} className="font-medium underline-offset-2 hover:underline">
            {m.customerName}
          </Link>
          <div className="text-sm text-slate-600">{kindLabel(m)}</div>
          <div className="text-sm text-slate-500">Appointment: {dateAndTime(m.bookingStartsAt, tz)}</div>
          {showError && m.lastError && <p className="mt-1 text-sm text-red-700">⚠ {m.lastError}</p>}
        </div>
      </div>
      <MessageButtons messageId={m.id} />
    </li>
  );

  return (
    <>
      <PageTitle
        title="Messages"
        subtitle={automated ? "Sent automatically" : "Tap to send each message from WhatsApp"}
        action={
          admin.role === "owner" ? (
            <Link href="/dashboard/settings/messages" className="min-h-11 pt-2 text-sm font-medium text-teal-700">
              Settings
            </Link>
          ) : undefined
        }
      />

      {problems.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-red-700 uppercase">Needs checking ({problems.length})</h2>
          <p className="mb-2 text-sm text-slate-500">These couldn&apos;t be sent automatically. Send them by hand, or skip them.</p>
          <ul className="space-y-3">{problems.map((m) => card(m, true))}</ul>
        </section>
      )}

      <section className="mb-6">
        <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">
          {automated ? "Waiting to be sent automatically" : "To send now"} ({due.length})
        </h2>
        {due.length === 0 ? (
          <EmptyState title="All caught up ✓">No messages are waiting to be sent.</EmptyState>
        ) : (
          <>
            {automated && (
              <p className="mb-2 text-sm text-slate-500">
                These go out within a few minutes. If they stay here, check that the reminder job is running (see the README).
              </p>
            )}
            <ul className="space-y-3">{due.map((m) => card(m))}</ul>
          </>
        )}
      </section>

      {upcoming.length > 0 && (
        <section className="mb-6">
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Coming up in the next 24 hours ({upcoming.length})</h2>
          <ul className="divide-y divide-slate-100 rounded-xl bg-white text-sm ring-1 ring-slate-200">
            {upcoming.map((m) => (
              <li key={m.id} className="flex items-center gap-3 px-4 py-2">
                <span className="w-16 shrink-0 font-medium whitespace-nowrap">{formatLocalTime(m.sendAt, tz)}</span>
                <span className="min-w-0 flex-1 truncate">
                  {m.customerName} <span className="text-slate-400">· {kindLabel(m)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Recently sent</h2>
        {sent.length === 0 ? (
          <p className="text-sm text-slate-500">Nothing sent yet.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl bg-white text-sm ring-1 ring-slate-200">
            {sent.map((l) => (
              <li key={l.id} className="px-4 py-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">{l.customerName ?? "Deleted customer"}</span>
                  <span className={`text-xs ${l.status === "failed" ? "text-red-700" : "text-slate-500"}`}>
                    {l.status === "failed" ? "Failed · " : ""}
                    {CHANNEL_LABEL[l.channel] ?? l.channel} · {dateAndTime(l.createdAt, tz)}
                  </span>
                </div>
                {l.body && <p className="mt-0.5 line-clamp-2 text-slate-500">{l.body}</p>}
                {l.error && <p className="text-xs text-red-700">{l.error}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
