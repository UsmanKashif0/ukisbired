/**
 * PRICING – pure maths (no database), shared by the server and the payment
 * form's live preview so both always show the same numbers.
 *
 *   plan price − discount = subtotal;   subtotal + tax = total
 *
 * e.g. Monthly Rs 5,000, 10% off -> Rs 4,500, + 16% tax (Rs 720) = Rs 5,220.
 * Everything is in whole rupees; tax and % discounts round to the nearest rupee.
 * Tax rates are stored in "basis points": 1600 = 16%, 1750 = 17.5%.
 */
import { SettingsError } from "@/lib/settings/errors";

export type DiscountKind = "percent" | "amount";
export interface Discount {
  kind: DiscountKind;
  /** 1–100 for percent; rupees for amount. */
  value: number;
}

export interface PriceBreakdown {
  listPricePkr: number;
  discountPkr: number;
  subtotalPkr: number;
  taxRateBp: number;
  taxPkr: number;
  totalPkr: number;
}

export const MAX_TAX_RATE_BP = 10_000; // 100%

/** Checks a discount and returns it cleaned up (throws a friendly error). */
export function cleanDiscount(d: { kind: string; value: unknown }): Discount {
  const value = Number(d.value);
  if (d.kind === "percent") {
    if (!Number.isInteger(value) || value < 1 || value > 100) throw new SettingsError("A % discount must be a whole number from 1 to 100");
    return { kind: "percent", value };
  }
  if (d.kind === "amount") {
    if (!Number.isInteger(value) || value < 1 || value > 10_000_000) throw new SettingsError("A discount amount must be a whole number of rupees");
    return { kind: "amount", value };
  }
  throw new SettingsError("Choose % or Rs for the discount");
}

/** The full price breakdown for one sale. */
export function priceFor(listPricePkr: number, discount: Discount | null, taxRateBp: number): PriceBreakdown {
  let discountPkr = 0;
  if (discount?.kind === "percent") discountPkr = Math.round((listPricePkr * discount.value) / 100);
  if (discount?.kind === "amount") discountPkr = discount.value;
  discountPkr = Math.min(discountPkr, listPricePkr); // never below zero
  const subtotalPkr = listPricePkr - discountPkr;
  const taxPkr = Math.round((subtotalPkr * taxRateBp) / 10_000);
  return { listPricePkr, discountPkr, subtotalPkr, taxRateBp, taxPkr, totalPkr: subtotalPkr + taxPkr };
}

/** "16%", "17.5%", "0%" */
export function taxLabel(taxRateBp: number) {
  return `${Number((taxRateBp / 100).toFixed(2))}%`;
}

/** Tax rate typed as a percentage ("16", "17.5") -> basis points. Throws if invalid. */
export function parseTaxPercent(input: string | number): number {
  const pct = Number(String(input).trim());
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) throw new SettingsError("Tax must be between 0% and 100%");
  const bp = Math.round(pct * 100);
  if (Math.abs(bp - pct * 100) > 1e-6) throw new SettingsError("Use at most 2 decimals, e.g. 16 or 17.5");
  return bp;
}

/** "20% off" / "Rs 1,000 off" */
export function discountLabel(d: Discount) {
  return d.kind === "percent" ? `${d.value}% off` : `Rs ${d.value.toLocaleString("en-PK")} off`;
}

/** The note saved on a membership, e.g. "20% off – friend of owner". */
export function discountNote(d: Discount, reason?: string | null) {
  const r = (reason ?? "").trim();
  return r ? `${discountLabel(d)} – ${r}` : discountLabel(d);
}
