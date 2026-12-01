/** RECORD PAYMENT / RENEW for one member. */
import { and, eq, inArray, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { Card, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { customers } from "@/lib/db/schema";
import { phoneDisplay } from "@/lib/format";
import { groupMembers, listPlans, memberStatus, membershipsOf } from "@/lib/members/memberships";
import { memberFees } from "@/lib/members/payments";
import { localToday } from "@/lib/time";
import { PayForm } from "./pay-form";

export default async function PayPage({ params }: PageProps<"/dashboard/members/[id]/pay">) {
  const { business, admin } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const db = getDb();
  const [member] = await db
    .select()
    .from(customers)
    .where(and(eq(customers.id, id), eq(customers.businessId, business.id), isNull(customers.deletedAt)));
  if (!member) notFound();

  const today = localToday(business.timezone);
  const [plans, history, fees] = await Promise.all([
    listPlans(db, business.id, { activeOnly: true }),
    membershipsOf(db, business.id, member.id),
    memberFees(db, business, member.id),
  ]);
  const status = memberStatus(history, today);
  // Pre-fill the partner(s) from their most recent multi-person plan, if any.
  const lastGroup = history.find((m) => m.groupId && m.status === "active");
  const lastPartners = lastGroup
    ? await db
        .select({ name: customers.name, phone: customers.phone })
        .from(customers)
        .where(
          inArray(
            customers.id,
            (await groupMembers(db, business.id, [lastGroup.groupId!])).filter((g) => g.customerId !== member.id).map((g) => g.customerId),
          ),
        )
    : [];

  return (
    <>
      <BackLink href={`/dashboard/customers/${member.id}`} label={member.name} />
      <PageTitle title="Record payment" subtitle={`${member.name} · ${phoneDisplay(member.phone)}`} />
      <Card>
        <PayForm
          customerId={member.id}
          plans={plans.map((p) => ({ id: p.id, name: p.name, durationMonths: p.durationMonths, pricePkr: p.pricePkr, people: p.people }))}
          coveredUntil={status.coveredUntil}
          lastPlanId={status.current?.planId ?? null}
          balancePkr={fees.balancePkr}
          lastPartners={lastPartners.filter((p) => p.phone).map((p) => ({ name: p.name, phone: phoneDisplay(p.phone) }))}
          savedDiscount={
            member.discountKind && member.discountValue
              ? { kind: member.discountKind as "percent" | "amount", value: member.discountValue, reason: member.discountReason }
              : null
          }
          taxRateBp={business.taxRateBp}
          canChangeDiscount={admin.role === "owner"}
          today={today}
        />
      </Card>
      {plans.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">No membership plans are on offer. Add one in Settings › Membership plans to renew members.</p>
      )}
    </>
  );
}
