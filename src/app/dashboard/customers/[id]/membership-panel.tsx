/**
 * MEMBERSHIP & PAYMENTS on a member's page: are they active, do they owe
 * money, the Record payment / Renew button, and their payment history.
 */
import Link from "next/link";
import { LinkButton } from "@/components/ui";
import type { DbOrTx } from "@/lib/db/client";
import { dayLabel, periodLabel, pkr } from "@/lib/format";
import { groupMembers, memberStatus, membershipsOf, type FeeStatus, type MemberStatus } from "@/lib/members/memberships";
import { DiscountForm } from "./discount-form";
import { discountLabel } from "@/lib/members/pricing";
import { checkInHistory } from "@/lib/members/checkins";
import { METHOD_LABELS, memberFees, paymentsOf } from "@/lib/members/payments";
import { localToday } from "@/lib/time";

function StatusLine({ status }: { status: MemberStatus }) {
  const plan = status.current?.planName;
  switch (status.state) {
    case "active":
      return <p className="font-medium text-emerald-800">✓ {plan} · active until {dayLabel(status.coveredUntil!)}</p>;
    case "ending_soon":
      return (
        <p className="font-medium text-amber-800">
          ⏳ {plan} · ends {status.daysLeft === 1 ? "today" : `in ${status.daysLeft} days`} ({dayLabel(status.coveredUntil!)})
        </p>
      );
    case "expired":
      return <p className="font-medium text-red-700">✕ Expired on {dayLabel(status.coveredUntil!)}</p>;
    default:
      return <p className="font-medium text-slate-600">No membership yet</p>;
  }
}

function FeeLine({ fee }: { fee: FeeStatus }) {
  if (fee.state === "paid") return <p className="text-sm text-slate-500">Fees: all paid</p>;
  const tone = fee.state === "overdue" ? "bg-red-50 text-red-800 ring-red-200" : "bg-amber-50 text-amber-900 ring-amber-200";
  return (
    <p className={`rounded-lg px-3 py-2 text-sm ring-1 ${tone}`}>
      <strong>
        {fee.state === "overdue" ? "Overdue" : "Due"}: {pkr(fee.totalPkr)}
      </strong>{" "}
      since {dayLabel(fee.dueSince!)}
      {fee.renewalPkr > 0 && fee.balancePkr > 0 && ` (${pkr(fee.balancePkr)} unpaid + ${pkr(fee.renewalPkr)} renewal)`}
      {fee.renewalPkr > 0 && fee.balancePkr === 0 && " – renewal not paid"}
    </p>
  );
}

export async function MembershipPanel(props: {
  db: DbOrTx;
  business: { id: string; timezone: string };
  customerId: string;
  canPay: boolean;
  /** Only the owner gives or changes discounts. */
  canEditDiscount: boolean;
  savedDiscount: { kind: "percent" | "amount"; value: number; reason: string | null } | null;
}) {
  const { db, business, customerId } = props;
  const today = localToday(business.timezone);
  const [periods, fee, paid, visits] = await Promise.all([
    membershipsOf(db, business.id, customerId),
    memberFees(db, business, customerId),
    paymentsOf(db, business.id, customerId),
    checkInHistory(db, business, customerId),
  ]);
  const status = memberStatus(periods, today);
  // Couple/group plans: who else is on each one, and who paid.
  const groupIds = [...new Set(periods.map((m) => m.groupId).filter((g): g is string => g !== null))];
  const groups = await groupMembers(db, business.id, groupIds);
  const shared = (groupId: string | null, pricePkr: number) => {
    if (!groupId) return "";
    const others = groups.filter((g) => g.groupId === groupId && g.customerId !== customerId);
    if (pricePkr > 0) return ` · with ${others.map((o) => o.name).join(", ")}`;
    const payer = others.find((o) => o.pays);
    return payer ? ` · paid by ${payer.name}` : "";
  };

  return (
    <section className="space-y-3 rounded-xl bg-white p-4 ring-1 ring-slate-200">
      <div className="space-y-2">
        <StatusLine status={status} />
        {status.current?.groupId && (
          <p className="text-sm text-slate-600">{shared(status.current.groupId, status.current.pricePkr).replace(/^ · /, "Shared plan ")}</p>
        )}
        <FeeLine fee={fee} />
        {props.canEditDiscount ? (
          <DiscountForm customerId={customerId} saved={props.savedDiscount} />
        ) : (
          props.savedDiscount && (
            <p className="text-sm font-medium text-teal-800">
              Discount: {discountLabel(props.savedDiscount)}
              {props.savedDiscount.reason ? ` (${props.savedDiscount.reason})` : ""}
            </p>
          )
        )}
      </div>
      {props.canPay && (
        <LinkButton href={`/dashboard/members/${customerId}/pay`} className="w-full">
          Record payment / Renew
        </LinkButton>
      )}

      {paid.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Payments</h3>
          <ul className="divide-y divide-slate-100 text-sm">
            {paid.slice(0, 12).map(({ payment: p, planName }) => (
              <li key={p.id}>
                <Link href={`/dashboard/payments/${p.id}`} className="flex min-h-11 items-center gap-3 py-2">
                  <span className={`w-24 shrink-0 font-semibold ${p.voidedAt ? "text-slate-400 line-through" : ""}`}>{pkr(p.amountPkr)}</span>
                  <span className="min-w-0 flex-1 truncate text-slate-600">
                    {dayLabel(p.paidOn)} · {METHOD_LABELS[p.method]}
                    {planName && ` · ${planName}`}
                    {p.voidedAt && <span className="ml-1 text-xs font-semibold text-red-700">VOID</span>}
                  </span>
                  <span className="text-xs text-slate-400">#{p.receiptNo}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div>
        <h3 className="mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Check-ins</h3>
        {visits.total === 0 ? (
          <p className="text-sm text-slate-500">Hasn&apos;t checked in yet.</p>
        ) : (
          <>
            <p className="text-sm text-slate-700">
              <strong>{visits.last30}</strong> in the last 30 days · {visits.total} in total
            </p>
            <p className="mt-1 text-sm text-slate-500">
              Last: {visits.recent.map((c) => dayLabel(c.checkinDate, { year: false })).join(", ")}
            </p>
          </>
        )}
      </div>

      {periods.length > 0 && (
        <div>
          <h3 className="mb-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">Membership history</h3>
          <ul className="space-y-1 text-sm text-slate-600">
            {periods.slice(0, 12).map((m) => (
              <li key={m.id} className={m.status === "cancelled" ? "text-slate-400 line-through" : ""}>
                {m.planName} · {periodLabel(m.startsOn, m.endsOn)}
                {m.pricePkr > 0 && ` · ${pkr(m.pricePkr)}`}
                {m.discountPkr > 0 && <span className="text-teal-700"> ({m.discountNote})</span>}
                {shared(m.groupId, m.pricePkr)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
