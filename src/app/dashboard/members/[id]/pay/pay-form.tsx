"use client";
/**
 * RECORD PAYMENT / RENEW – one form for the front desk.
 * "Renew + pay" adds the next membership period and records the money;
 * "Payment only" records money towards what they owe (or anything else).
 */
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ActionMessage, useAction } from "@/components/use-action";
import { Button, Label, Spinner, inputClass } from "@/components/ui";
import { dayLabel, periodLabel, pkr } from "@/lib/format";
import { periodEnd } from "@/lib/members/status";
import { addDays } from "@/lib/time";
import { recordPaymentAction } from "../../actions";

export interface PayFormPlan {
  id: string;
  name: string;
  durationMonths: number;
  pricePkr: number;
}

const METHODS = [
  ["cash", "Cash"],
  ["bank", "Bank"],
  ["jazzcash", "JazzCash"],
  ["easypaisa", "Easypaisa"],
  ["other", "Other"],
] as const;
type Method = (typeof METHODS)[number][0];

const chip = (on: boolean) =>
  `min-h-11 rounded-lg px-3 text-sm font-medium ring-1 ${on ? "bg-teal-700 text-white ring-teal-700" : "bg-white text-slate-700 ring-slate-300"}`;

export function PayForm(props: {
  customerId: string;
  plans: PayFormPlan[];
  /** Last day of current cover (null = never had a membership). */
  coveredUntil: string | null;
  /** The plan they were last on, to pre-select. */
  lastPlanId: string | null;
  /** Money already owed on earlier periods. */
  balancePkr: number;
  today: string;
}) {
  const { customerId, plans, coveredUntil, balancePkr, today } = props;
  const router = useRouter();
  const { pending, message, run } = useAction();

  const active = coveredUntil !== null && coveredUntil >= today;
  const [mode, setMode] = useState<"renew" | "pay">(plans.length === 0 || (balancePkr > 0 && active) ? "pay" : "renew");
  const [planId, setPlanId] = useState(plans.find((p) => p.id === props.lastPlanId)?.id ?? plans[0]?.id ?? "");
  const plan = plans.find((p) => p.id === planId);
  const [amount, setAmount] = useState(String(mode === "renew" ? (plan?.pricePkr ?? "") : balancePkr || ""));
  const [method, setMethod] = useState<Method>("cash");
  const [paidOn, setPaidOn] = useState(today);
  const [startOn, setStartOn] = useState(today);
  const [note, setNote] = useState("");

  // What the new period will be (same rule as the server: carry on if still active).
  const newStart = active ? addDays(coveredUntil!, 1) : startOn;
  const newEnd = plan ? periodEnd(newStart, plan.durationMonths) : null;

  function chooseMode(m: "renew" | "pay") {
    setMode(m);
    setAmount(String(m === "renew" ? (plan?.pricePkr ?? "") : balancePkr || ""));
  }
  function choosePlan(p: PayFormPlan) {
    setPlanId(p.id);
    setAmount(String(p.pricePkr));
  }

  const amountNum = amount === "" ? NaN : Number(amount);
  const canSubmit = !pending && Number.isFinite(amountNum) && (mode === "renew" ? Boolean(plan) && amountNum >= 0 : amountNum > 0);

  function submit() {
    run(
      () =>
        recordPaymentAction(customerId, {
          amountPkr: amountNum,
          method,
          paidOn,
          note: note || undefined,
          renewPlanId: mode === "renew" ? planId : undefined,
          renewStartOn: mode === "renew" && !active ? startOn : undefined,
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
        <div className="space-y-3">
          <div>
            <Label>Plan</Label>
            <div className="flex flex-wrap gap-2">
              {plans.map((p) => (
                <button key={p.id} type="button" aria-pressed={p.id === planId} onClick={() => choosePlan(p)} className={chip(p.id === planId)}>
                  {p.name} · {pkr(p.pricePkr)}
                </button>
              ))}
            </div>
          </div>
          {!active && (
            <div>
              <Label htmlFor="pay-start">Membership starts</Label>
              <input
                id="pay-start"
                type="date"
                value={startOn}
                min={addDays(today, -31)}
                max={today}
                onChange={(e) => setStartOn(e.target.value || today)}
                className={inputClass}
              />
              <p className="mt-1 text-xs text-slate-500">Usually today. Pick an earlier day if they kept coming and are paying late.</p>
            </div>
          )}
          {newEnd && (
            <p className="rounded-lg bg-teal-50 px-3 py-2 text-sm text-teal-900">
              New period: <strong>{periodLabel(newStart, newEnd)}</strong>
              {active && <span className="block text-xs">Starts after their current membership ends on {dayLabel(coveredUntil!)}.</span>}
            </p>
          )}
        </div>
      )}

      {balancePkr > 0 && (
        <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
          They already owe {pkr(balancePkr)} from before.
          {mode === "renew" && " Anything paid above the plan price goes towards that."}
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
          onChange={(e) => setAmount(e.target.value)}
          className={`${inputClass} text-lg font-semibold`}
        />
        {mode === "renew" && plan && amountNum >= 0 && amountNum < plan.pricePkr && (
          <p className="mt-1 text-xs text-amber-800">
            {amountNum === 0 ? "Renew now, pay later: " : "Part payment: "}
            {pkr(plan.pricePkr - amountNum)} will show as due.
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
