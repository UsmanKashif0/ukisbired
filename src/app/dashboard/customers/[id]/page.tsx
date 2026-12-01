/** CUSTOMER PROFILE: contact, stats and full booking history. */
import Link from "next/link";
import { notFound } from "next/navigation";
import { NoShowFlag, StatusBadge } from "@/components/status-badge";
import { Card, EmptyState, LinkButton, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { getCustomerProfile } from "@/lib/dashboard/queries";
import { dateAndTime, phoneDisplay } from "@/lib/format";
import { desc, eq } from "drizzle-orm";
import { messageLog } from "@/lib/db/schema";
import { DeleteCustomerButton } from "./delete-customer-button";
import { MembershipPanel } from "./membership-panel";
import { OptOutButton } from "./opt-out-button";
import { RenameForm } from "./rename-form";

export default async function CustomerPage({ params }: PageProps<"/dashboard/customers/[id]">) {
  const { business, admin } = await requireAdmin();
  const owner = admin.role === "owner";
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const profile = await getCustomerProfile(getDb(), business.id, id);
  if (!profile) notFound();
  const { customer, history, stats } = profile;
  const tz = business.timezone;
  const messages = await getDb()
    .select()
    .from(messageLog)
    .where(eq(messageLog.customerId, customer.id))
    .orderBy(desc(messageLog.createdAt))
    .limit(20);

  return (
    <>
      <PageTitle
        title={customer.name}
        subtitle={phoneDisplay(customer.phone)}
        action={customer.phone ? <LinkButton href={`/dashboard/bookings/new?customer=${customer.id}`}>+ Book</LinkButton> : undefined}
      />

      <div className="space-y-4">
        <MembershipPanel
          db={getDb()}
          business={business}
          customerId={customer.id}
          canPay={!customer.deletedAt}
          canEditDiscount={owner && !customer.deletedAt}
          savedDiscount={
            customer.discountKind && customer.discountValue
              ? { kind: customer.discountKind as "percent" | "amount", value: customer.discountValue, reason: customer.discountReason }
              : null
          }
        />

        <Card>
          <div className="flex flex-wrap items-center gap-2">
            <NoShowFlag count={stats.noShows} />
            {customer.optedOutAt && (
              <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Opted out of messages</span>
            )}
          </div>
          <dl className="mt-2 grid grid-cols-4 gap-2 text-center">
            {[
              ["Visits", stats.completed],
              ["Upcoming", stats.upcoming],
              ["No-shows", stats.noShows],
              ["Cancelled", stats.cancelled],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-slate-50 py-2">
                <dt className="text-[11px] text-slate-500">{label}</dt>
                <dd className="text-lg font-semibold">{value}</dd>
              </div>
            ))}
          </dl>
          {customer.phone && <RenameForm customerId={customer.id} name={customer.name} />}
          {customer.phone && <OptOutButton customerId={customer.id} optedOut={customer.optedOutAt !== null} />}
          {customer.deletedAt ? (
            <p className="mt-3 text-sm text-slate-500">This customer&apos;s personal data was deleted.</p>
          ) : !owner ? null : (
            <div className="mt-3 border-t border-slate-100 pt-2">
              <DeleteCustomerButton customerId={customer.id} upcoming={stats.upcoming} />
            </div>
          )}
        </Card>

        <section>
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Booking history</h2>
          {history.length === 0 ? (
            <EmptyState title="No bookings yet" />
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">
              {history.map((b) => (
                <li key={b.id}>
                  <Link href={`/dashboard/bookings/${b.id}`} className="flex items-center gap-3 px-4 py-3 text-sm">
                    <div className="min-w-0 flex-1">
                      <div className="font-medium">{dateAndTime(b.startsAt, tz)}</div>
                      <div className="truncate text-slate-500">
                        {b.services} · {b.staff}
                      </div>
                    </div>
                    <StatusBadge status={b.status} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section>
          <h2 className="mb-2 text-sm font-semibold tracking-wide text-slate-500 uppercase">Messages sent</h2>
          {messages.length === 0 ? (
            <p className="text-sm text-slate-500">No messages sent yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100 rounded-xl bg-white text-sm ring-1 ring-slate-200">
              {messages.map((m) => (
                <li key={m.id} className="px-4 py-2">
                  <div className={`text-xs ${m.status === "failed" ? "text-red-700" : "text-slate-500"}`}>
                    {dateAndTime(m.createdAt, tz)} · {m.status === "failed" ? `Failed: ${m.error ?? ""}` : "Sent"}
                  </div>
                  {m.body && <p className="text-slate-700">{m.body}</p>}
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}
