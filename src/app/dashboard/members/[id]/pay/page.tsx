/** RECORD PAYMENT / RENEW for one member. */
import { and, eq, isNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { Card, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { customers } from "@/lib/db/schema";
import { phoneDisplay } from "@/lib/format";
import { listPlans, memberStatus, membershipsOf } from "@/lib/members/memberships";
import { memberFees } from "@/lib/members/payments";
import { localToday } from "@/lib/time";
import { PayForm } from "./pay-form";

export default async function PayPage({ params }: PageProps<"/dashboard/members/[id]/pay">) {
  const { business } = await requireAdmin();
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

  return (
    <>
      <BackLink href={`/dashboard/customers/${member.id}`} label={member.name} />
      <PageTitle title="Record payment" subtitle={`${member.name} · ${phoneDisplay(member.phone)}`} />
      <Card>
        <PayForm
          customerId={member.id}
          plans={plans.map((p) => ({ id: p.id, name: p.name, durationMonths: p.durationMonths, pricePkr: p.pricePkr }))}
          coveredUntil={status.coveredUntil}
          lastPlanId={status.current?.planId ?? null}
          balancePkr={fees.balancePkr}
          today={today}
        />
      </Card>
      {plans.length === 0 && (
        <p className="mt-3 text-sm text-slate-500">No membership plans are on offer. Add one in Settings › Membership plans to renew members.</p>
      )}
    </>
  );
}
