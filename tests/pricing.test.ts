/** Price maths: fee − discount + tax. Pure – no database. */
import { describe, expect, it } from "vitest";
import { cleanDiscount, discountLabel, discountNote, parseTaxPercent, priceFor, taxLabel } from "@/lib/members/pricing";

describe("priceFor", () => {
  it("adds 16% tax to the fee", () => {
    expect(priceFor(5000, null, 1600)).toEqual({ listPricePkr: 5000, discountPkr: 0, subtotalPkr: 5000, taxRateBp: 1600, taxPkr: 800, totalPkr: 5800 });
  });
  it("takes the discount off BEFORE tax", () => {
    expect(priceFor(5000, { kind: "percent", value: 10 }, 1600)).toMatchObject({ discountPkr: 500, subtotalPkr: 4500, taxPkr: 720, totalPkr: 5220 });
    expect(priceFor(5000, { kind: "amount", value: 1000 }, 1600)).toMatchObject({ discountPkr: 1000, taxPkr: 640, totalPkr: 4640 });
  });
  it("rounds to the nearest rupee", () => {
    expect(priceFor(1999, null, 1600).taxPkr).toBe(320); // 319.84
    expect(priceFor(1999, { kind: "percent", value: 15 }, 0).discountPkr).toBe(300); // 299.85
    expect(priceFor(1000, null, 1750).totalPkr).toBe(1175); // 17.5%
  });
  it("never goes below zero, and 100% off is free", () => {
    expect(priceFor(5000, { kind: "amount", value: 9000 }, 1600)).toMatchObject({ discountPkr: 5000, taxPkr: 0, totalPkr: 0 });
    expect(priceFor(5000, { kind: "percent", value: 100 }, 1600).totalPkr).toBe(0);
  });
  it("0% tax = no tax", () => expect(priceFor(5000, null, 0).totalPkr).toBe(5000));
});

describe("checking inputs", () => {
  it("accepts sensible discounts and explains bad ones", () => {
    expect(cleanDiscount({ kind: "percent", value: "20" })).toEqual({ kind: "percent", value: 20 });
    expect(() => cleanDiscount({ kind: "percent", value: 0 })).toThrow(/1 to 100/);
    expect(() => cleanDiscount({ kind: "percent", value: 120 })).toThrow(/1 to 100/);
    expect(() => cleanDiscount({ kind: "percent", value: 12.5 })).toThrow(/1 to 100/);
    expect(() => cleanDiscount({ kind: "amount", value: -5 })).toThrow(/whole number/);
    expect(() => cleanDiscount({ kind: "half", value: 5 })).toThrow(/% or Rs/);
  });
  it("reads tax percentages", () => {
    expect(parseTaxPercent("16")).toBe(1600);
    expect(parseTaxPercent("17.5")).toBe(1750);
    expect(parseTaxPercent(0)).toBe(0);
    expect(() => parseTaxPercent("-1")).toThrow(/between 0% and 100%/);
    expect(() => parseTaxPercent("abc")).toThrow(/between 0% and 100%/);
    expect(() => parseTaxPercent("16.255")).toThrow(/2 decimals/);
  });
  it("labels", () => {
    expect(taxLabel(1600)).toBe("16%");
    expect(taxLabel(1750)).toBe("17.5%");
    expect(discountLabel({ kind: "amount", value: 1000 })).toBe("Rs 1,000 off");
    expect(discountNote({ kind: "percent", value: 20 }, " friend of owner ")).toBe("20% off – friend of owner");
    expect(discountNote({ kind: "percent", value: 20 }, "")).toBe("20% off");
  });
});
