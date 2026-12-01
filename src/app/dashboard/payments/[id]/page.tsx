/**
 * RECEIPT for one payment. Staff can show it on screen, print it, or take a
 * screenshot to send on WhatsApp. A voided payment is clearly marked VOID.
 */
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { Alert } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { dateAndTime, dayLabel, periodLabel, phoneDisplay, pkr } from "@/lib/format";
import { METHOD_LABELS, getReceipt } from "@/lib/members/payments";
import { taxLabel } from "@/lib/members/pricing";
import { PrintButton, VoidPaymentButton } from "./receipt-actions";

export default async function ReceiptPage({ params, searchParams }: PageProps<"/dashboard/payments/[id]">) {
  const { business, admin } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const receipt = await getReceipt(getDb(), business.id, id);
  if (!receipt) notFound();
  const justRecorded = (await searchParams).new === "1";
  const { payment, member, membership } = receipt;
  const voided = payment.voidedAt !== null;

  const rows: [string, string][] = [
    ["Member", member.name],
    ["Phone", phoneDisplay(member.phone)],
    ["Date", dayLabel(payment.paidOn)],
    ["Paid by", METHOD_LABELS[payment.method]],
    ...(membership ? ([["For", `${membership.planName}, ${periodLabel(membership.startsOn, membership.endsOn)}`]] as [string, string][]) : []),
    ...(receipt.coversNames.length > 1 ? ([["Covers", receipt.coversNames.join(", ")]] as [string, string][]) : []),
    ...(payment.note ? ([["Note", payment.note]] as [string, string][]) : []),
  ];

  return (
    <>
      <div className="print:hidden">
        <BackLink href={`/dashboard/customers/${member.id}`} label={member.name} />
        {justRecorded && !voided && (
          <div className="mb-3">
            <Alert tone="success">✓ Payment recorded.</Alert>
          </div>
        )}
      </div>

      <article className="relative overflow-hidden rounded-xl bg-white p-5 ring-1 ring-slate-200 print:ring-0">
        {voided && (
          <div aria-hidden className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="-rotate-12 rounded-lg border-4 border-red-600 px-4 text-5xl font-black text-red-600 opacity-30">VOID</span>
          </div>
        )}
        <header className="border-b border-dashed border-slate-300 pb-3 text-center">
          <h1 className="text-lg font-bold">{receipt.business.name}</h1>
          {receipt.business.address && <p className="text-xs text-slate-500">{receipt.business.address}</p>}
          {receipt.business.phone && <p className="text-xs text-slate-500">{receipt.business.phone}</p>}
          <p className="mt-2 text-sm font-medium">
            Payment receipt #{payment.receiptNo}
            {voided && <span className="text-red-700"> – VOID</span>}
          </p>
        </header>

        <p className="py-4 text-center text-3xl font-bold">{pkr(payment.amountPkr)}</p>

        <dl className="space-y-1.5 text-sm">
          {rows.map(([label, value]) => (
            <div key={label} className="flex gap-3">
              <dt className="w-20 shrink-0 text-slate-500">{label}</dt>
              <dd className="font-medium">{value}</dd>
            </div>
          ))}
        </dl>

        {/* The membership's price breakdown (fee − discount + tax = total). */}
        {membership && membership.listPricePkr > 0 && (membership.discountPkr > 0 || membership.taxPkr > 0) && (
          <dl className="mt-4 space-y-0.5 border-t border-dashed border-slate-300 pt-3 text-sm">
            <div className="flex justify-between">
              <dt className="text-slate-500">Membership fee</dt>
              <dd>{pkr(membership.listPricePkr)}</dd>
            </div>
            {membership.discountPkr > 0 && (
              <div className="flex justify-between gap-3">
                <dt className="text-slate-500">Discount{membership.discountNote ? ` (${membership.discountNote})` : ""}</dt>
                <dd className="shrink-0">− {pkr(membership.discountPkr)}</dd>
              </div>
            )}
            {membership.taxPkr > 0 && (
              <div className="flex justify-between">
                <dt className="text-slate-500">Tax ({taxLabel(membership.taxRateBp)})</dt>
                <dd>+ {pkr(membership.taxPkr)}</dd>
              </div>
            )}
            <div className="flex justify-between font-semibold">
              <dt>Membership total</dt>
              <dd>{pkr(membership.pricePkr)}</dd>
            </div>
          </dl>
        )}

        {voided ? (
          <p className="mt-4 rounded-lg bg-red-50 px-3 py-2 text-center text-sm font-medium text-red-800">
            This payment was voided and doesn&apos;t count.
          </p>
        ) : (
          <p
            className={`mt-4 rounded-lg px-3 py-2 text-center text-sm font-medium ${receipt.balanceAfterPkr > 0 ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}
          >
            {receipt.balanceAfterPkr > 0 ? `Balance still due: ${pkr(receipt.balanceAfterPkr)}` : "Fully paid – thank you!"}
          </p>
        )}
        <p className="mt-3 text-center text-[11px] text-slate-400">
          Recorded {dateAndTime(payment.createdAt, business.timezone)}
          {voided && ` · voided ${dateAndTime(payment.voidedAt!, business.timezone)}`}
        </p>
      </article>

      <div className="mt-4 space-y-3 print:hidden">
        <PrintButton />
        {!voided && admin.role === "owner" && <VoidPaymentButton paymentId={payment.id} />}
      </div>
    </>
  );
}
