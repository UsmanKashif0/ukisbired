/** MEMBERSHIP PLANS: the plans the gym sells (e.g. Monthly, Yearly). Tap a plan to edit it. */
import { BackLink } from "@/components/back-link";
import { Card, EmptyState, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { pkr } from "@/lib/format";
import { listPlans } from "@/lib/members/memberships";
import { priceFor, taxLabel } from "@/lib/members/pricing";
import { PlanForm } from "./plan-form";
import { TaxForm } from "./tax-form";

const length = (months: number) => (months === 12 ? "1 year" : months === 1 ? "1 month" : `${months} months`);

export default async function PlansPage() {
  const { business } = await requireAdmin();
  const plans = await listPlans(getDb(), business.id);

  return (
    <>
      <BackLink href="/dashboard/settings" label="Settings" />
      <PageTitle title="Membership plans" subtitle="Set your own fees. Changing a fee only affects future sales and renewals." />
      <Card className="mb-4">
        <TaxForm taxRateBp={business.taxRateBp} />
      </Card>
      {plans.length === 0 ? (
        <EmptyState title="No plans yet">Add your first plan below.</EmptyState>
      ) : (
        <ul className="mb-6 space-y-2">
          {plans.map((p) => (
            <li key={p.id} className={`rounded-xl bg-white ring-1 ring-slate-200 ${p.active ? "" : "opacity-60"}`}>
              <details>
                <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-3">
                  <div className="flex-1">
                    <div className="font-medium">
                      {p.name}
                      {!p.active && <span className="ml-1 text-xs font-normal text-slate-500">(not offered)</span>}
                    </div>
                    <div className="text-sm text-slate-500">
                      {length(p.durationMonths)}
                      {p.people > 1 && ` · ${p.people} people`} · {pkr(p.pricePkr)}
                      {business.taxRateBp > 0 && ` + ${taxLabel(business.taxRateBp)} = ${pkr(priceFor(p.pricePkr, null, business.taxRateBp).totalPkr)}`}
                    </div>
                  </div>
                  <span className="text-sm text-teal-700">Edit</span>
                </summary>
                <div className="border-t border-slate-100 px-4 py-4">
                  <PlanForm
                    id={p.id}
                    taxRateBp={business.taxRateBp}
                    initial={{
                      name: p.name,
                      durationMonths: String(p.durationMonths),
                      pricePkr: String(p.pricePkr),
                      people: String(p.people),
                      active: p.active,
                    }}
                  />
                </div>
              </details>
            </li>
          ))}
        </ul>
      )}
      <Card>
        <h2 className="mb-3 font-semibold">Add a plan</h2>
        <PlanForm taxRateBp={business.taxRateBp} />
      </Card>
    </>
  );
}
