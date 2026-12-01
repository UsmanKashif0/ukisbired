"use client";
/**
 * RECORD PAYMENT / RENEW – one form for the front desk.
 * "Renew + pay" adds the next membership period and records the money,
 * showing the price breakdown (fee − discount + tax = total).
 * "Payment only" records money towards what they owe (or anything else).
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { dayLabel, periodLabel, pkr } from "@/lib/format";
import { discountLabel, priceFor, taxLabel, type Discount } from "@/lib/members/pricing";
import { periodEnd } from "@/lib/members/status";
import { addDays } from "@/lib/time";
import { recordPaymentAction } from "../../actions";

export interface PayFormPlan {
  id: string;
  name: string;
  durationMonths: number;
  pricePkr: number;
  people: number;
}

const METHODS = [
  ["cash", "Cash"],
  ["bank", "Bank"],
  ["jazzcash", "JazzCash"],
  ["easypaisa", "Easypaisa"],
  ["other", "Other"],
] as const;
type Method = (typeof METHODS)[number][0];
/** saved = the member's standing discount; none = no discount this time; custom = typed here. */
type DiscountMode = "saved" | "none" | "custom";

const chip = (on: boolean) =>
  `min-h-11 rounded-lg px-3 text-sm font-medium ring-1 ${on ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300"}`;

export function PayForm(props: {
  customerId: string;
  plans: PayFormPlan[];
  /** Last day of current cover (null = never had a membership). */
  coveredUntil: string | null;
  /** The plan they were last on, to pre-select. */
  lastPlanId: string | null;
  /** Who shared their last multi-person plan, to pre-fill. */
  lastPartners: { name: string; phone: string }[];
  /** Money already owed on earlier periods. */
  balancePkr: number;
  savedDiscount: (Discount & { reason: string | null }) | null;
  taxRateBp: number;
  /** Employees use the saved discount as it is; only the owner can change it. */
  canChangeDiscount: boolean;
  today: string;
}) {
  const { customerId, plans, coveredUntil, balancePkr, savedDiscount, taxRateBp, today } = props;
  const router = useRouter();
  const { pending, message, run } = useAction();

  const active = coveredUntil !== null && coveredUntil >= today;
  const [mode, setMode] = useState<"renew" | "pay">(plans.length === 0 || (balancePkr > 0 && active) ? "pay" : "renew");
  const [planId, setPlanId] = useState(plans.find((p) => p.id === props.lastPlanId)?.id ?? plans[0]?.id ?? "");
  const plan = plans.find((p) => p.id === planId);
  const [discountMode, setDiscountMode] = useState<DiscountMode>(savedDiscount ? "saved" : "none");
  const [custom, setCustom] = useState<{ kind: Discount["kind"]; value: string }>({ kind: "percent", value: "" });
  const [partners, setPartners] = useState(props.lastPartners);
  const [method, setMethod] = useState<Method>("cash");
  const [paidOn, setPaidOn] = useState(today);
  const [startOn, setStartOn] = useState(today);
  const [note, setNote] = useState("");

  // The discount in use, and the resulting price (same maths as the server).
  const customValue = Number(custom.value);
  const discount: Discount | null =
    discountMode === "saved"
      ? savedDiscount
      : discountMode === "custom" && Number.isInteger(customValue) && customValue > 0
        ? { kind: custom.kind, value: customValue }
        : null;
  const price = plan ? priceFor(plan.pricePkr, discount, taxRateBp) : null;

  const [amount, setAmount] = useState(String(mode === "renew" ? (price?.totalPkr ?? "") : balancePkr || ""));
  const [amountTouched, setAmountTouched] = useState(false);
  // Keep the amount equal to the total until staff type their own.
  const suggested = mode === "renew" ? price?.totalPkr : balancePkr || undefined;
  if (!amountTouched && suggested !== undefined && amount !== String(suggested)) setAmount(String(suggested));

  // Partners on a couple/group plan: exactly people − 1 of them.
  const needed = plan && mode === "renew" ? plan.people - 1 : 0;
  if (partners.length !== needed && mode === "renew") {
    setPartners(Array.from({ length: needed }, (_, i) => partners[i] ?? { name: "", phone: "" }));
  }
  const partnersOk = partners.slice(0, needed).every((p) => p.name.trim().length >= 2 && p.phone.replace(/\D/g, "").length >= 10);

  // A backdated start can't overlap their last membership (nobody pays twice for a day).
  const monthAgo = addDays(today, -31);
  const earliestStart = coveredUntil && addDays(coveredUntil, 1) > monthAgo ? addDays(coveredUntil, 1) : monthAgo;

  // What the new period will be (same rule as the server: carry on if still active).
  const newStart = active ? addDays(coveredUntil!, 1) : startOn;
  const newEnd = plan ? periodEnd(newStart, plan.durationMonths) : null;

  const amountNum = amount === "" ? NaN : Number(amount);
  const canSubmit =
    !pending &&
    Number.isFinite(amountNum) &&
    (mode === "renew" ? Boolean(plan) && amountNum >= 0 && partnersOk && (discountMode !== "custom" || discount !== null) : amountNum > 0);

  function chooseMode(m: "renew" | "pay") {
    setMode(m);
    setAmountTouched(false);
    setAmount(m === "pay" ? String(balancePkr || "") : String(price?.totalPkr ?? ""));
  }

  function submit() {
    run(
      () =>
        recordPaymentAction(customerId, {
          amountPkr: amountNum,
          method,
          paidOn,
          note: note || undefined,
          ...(mode === "renew"
            ? {
                renewPlanId: planId,
                renewStartOn: active ? undefined : startOn,
                // Left out = the saved discount (the server looks it up); null = none.
                ...(discountMode === "saved" ? {} : { discount: discountMode === "none" ? null : discount }),
                partners: partners.slice(0, needed),
              }
            : {}),
        }),
      (data) => {
        router.push(data.paymentId ? `/dashboard/payments/${data.paymentId}?new=1` : `/dashboard/customers/${customerId}`);
      },
    );
  }

  return (
    <form
      className="space-y-5"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        <button type="button" aria-pressed={mode === "renew"} disabled={plans.length === 0} onClick={() => chooseMode("renew")} className={chip(mode === "renew")}>
          Renew + pay
        </button>
        <button type="button" aria-pressed={mode === "pay"} onClick={() => chooseMode("pay")} className={chip(mode === "pay")}>
          Payment only
        </button>
      </div>

      {mode === "renew" && (
        <div className="space-y-4">
          <div>
            <Label>Plan</Label>
            <div className="flex flex-wrap gap-2">
              {plans.map((p) => (
                <button key={p.id} type="button" aria-pressed={p.id === planId} onClick={() => setPlanId(p.id)} className={chip(p.id === planId)}>
                  {p.name} · {pkr(p.pricePkr)}
                </button>
              ))}
            </div>
          </div>

          {needed > 0 && (
            <div className="space-y-2">
              <Label>{needed === 1 ? "Partner (also gets this membership)" : `The other ${needed} people on this plan`}</Label>
              {partners.slice(0, needed).map((p, i) => (
                <div key={i} className="grid grid-cols-2 gap-2">
                  <input
                    aria-label={`Person ${i + 2} name`}
                    placeholder="Name"
                    value={p.name}
                    onChange={(e) => setPartners((list) => list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
                    className={inputClass}
                  />
                  <input
                    aria-label={`Person ${i + 2} mobile`}
                    type="tel"
                    inputMode="tel"
                    placeholder="0300 1234567"
                    value={p.phone}
                    onChange={(e) => setPartners((list) => list.map((x, j) => (j === i ? { ...x, phone: e.target.value } : x)))}
                    className={inputClass}
                  />
                </div>
              ))}
              <p className="text-xs text-slate-500">If the number is already saved, that member is used. This member pays for everyone.</p>
            </div>
          )}

          {props.canChangeDiscount ? (
            <div>
              <Label>Discount</Label>
              <div className="flex flex-wrap gap-2">
                {savedDiscount && (
                  <button type="button" aria-pressed={discountMode === "saved"} onClick={() => setDiscountMode("saved")} className={chip(discountMode === "saved")}>
                    Saved: {discountLabel(savedDiscount)}
                  </button>
                )}
                <button type="button" aria-pressed={discountMode === "none"} onClick={() => setDiscountMode("none")} className={chip(discountMode === "none")}>
                  None
                </button>
                <button type="button" aria-pressed={discountMode === "custom"} onClick={() => setDiscountMode("custom")} className={chip(discountMode === "custom")}>
                  Other…
                </button>
              </div>
              {discountMode === "custom" && (
                <div className="mt-2 flex gap-2">
                  <div className="flex shrink-0 overflow-hidden rounded-lg ring-1 ring-slate-300">
                    {(["percent", "amount"] as const).map((k) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={custom.kind === k}
                        onClick={() => setCustom((c) => ({ ...c, kind: k }))}
                        className={`min-h-11 px-3 text-sm font-medium ${custom.kind === k ? "bg-teal-700 text-white" : "bg-white text-slate-700"}`}
                      >
                        {k === "percent" ? "%" : "Rs"}
                      </button>
                    ))}
                  </div>
                  <input
                    aria-label="Discount"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={custom.kind === "percent" ? 100 : undefined}
                    value={custom.value}
                    onChange={(e) => setCustom((c) => ({ ...c, value: e.target.value }))}
                    placeholder={custom.kind === "percent" ? "e.g. 10" : "e.g. 500"}
                    className={inputClass}
                  />
                </div>
              )}
            </div>
          ) : (
            savedDiscount && <p className="text-sm text-teal-800">Discount: {discountLabel(savedDiscount)} (set by the owner)</p>
          )}

          {!active && (
            <div>
              <Label htmlFor="pay-start">Membership starts</Label>
              <input
                id="pay-start"
                type="date"
                value={startOn}
                min={earliestStart}
                max={today}
                onChange={(e) => setStartOn(e.target.value || today)}
                className={inputClass}
              />
              <p className="mt-1 text-xs text-slate-500">Usually today. Pick an earlier day if they kept coming and are paying late.</p>
            </div>
          )}

          {price && newEnd && (
            <div className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">
              <p>
                New period: <strong>{periodLabel(newStart, newEnd)}</strong>
                {active && <span className="block text-xs">Starts after their current membership ends on {dayLabel(coveredUntil!)}.</span>}
              </p>
              <dl className="mt-2 space-y-0.5 border-t border-teal-200 pt-2">
                <div className="flex justify-between">
                  <dt>Fee</dt>
                  <dd>{pkr(price.listPricePkr)}</dd>
                </div>
                {price.discountPkr > 0 && (
                  <div className="flex justify-between">
                    <dt>Discount ({discountLabel(discount!)})</dt>
                    <dd>− {pkr(price.discountPkr)}</dd>
                  </div>
                )}
                {taxRateBp > 0 && (
                  <div className="flex justify-between">
                    <dt>Tax ({taxLabel(taxRateBp)})</dt>
                    <dd>+ {pkr(price.taxPkr)}</dd>
                  </div>
                )}
                <div className="flex justify-between font-semibold">
                  <dt>Total</dt>
                  <dd>{pkr(price.totalPkr)}</dd>
                </div>
              </dl>
            </div>
          )}
        </div>
      )}

      {balancePkr > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          They already owe {pkr(balancePkr)} from before.
          {mode === "renew" && " Anything paid above the total goes towards that."}
        </p>
      )}

      <div>
        <Label htmlFor="pay-amount">Amount received (Rs)</Label>
        <input
          id="pay-amount"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          value={amount}
          onChange={(e) => {
            setAmountTouched(true);
            setAmount(e.target.value);
          }}
          className={`${inputClass} text-lg font-semibold`}
        />
        {mode === "renew" && price && amountNum >= 0 && amountNum < price.totalPkr && (
          <p className="mt-1 text-xs text-amber-800">
            {amountNum === 0 ? "Renew now, pay later: " : "Part payment: "}
            {pkr(price.totalPkr - amountNum)} will show as due.
          </p>
        )}
      </div>

      <div>
        <Label>Paid by</Label>
        <div className="flex flex-wrap gap-2">
          {METHODS.map(([value, label]) => (
            <button key={value} type="button" aria-pressed={method === value} onClick={() => setMethod(value)} className={chip(method === value)}>
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <Label htmlFor="pay-date">Date received</Label>
          <input
            id="pay-date"
            type="date"
            value={paidOn}
            min={addDays(today, -31)}
            max={today}
            onChange={(e) => setPaidOn(e.target.value || today)}
            className={inputClass}
          />
        </div>
        <div>
          <Label htmlFor="pay-note">Note (optional)</Label>
          <input id="pay-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder="e.g. TID 12345" className={inputClass} />
        </div>
      </div>

      <ActionMessage message={message} />
      <Button type="submit" disabled={!canSubmit} className="w-full">
        {pending && <Spinner />}{" "}
        {mode === "renew" ? (amountNum > 0 ? `Renew and record ${pkr(amountNum)}` : "Renew (pay later)") : `Record ${Number.isFinite(amountNum) ? pkr(amountNum) : "payment"}`}
      </Button>
    </form>
  );
}
