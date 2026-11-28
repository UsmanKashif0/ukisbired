import { describe, expect, it } from "vitest";
import { formatPkPhone, normalizePkPhone, waNumber } from "@/lib/phone";

describe("normalizePkPhone", () => {
  const valid = [
    "03001234567",
    "0300-1234567",
    "0300 1234567",
    "+92 300 1234567",
    "+923001234567",
    "+92-300-1234567",
    "0092 300 1234567",
    "923001234567",
    "3001234567",
    " (0300) 123-4567 ",
  ];
  for (const input of valid) {
    it(`accepts "${input}"`, () => {
      expect(normalizePkPhone(input)).toEqual({ ok: true, e164: "+923001234567" });
    });
  }

  it("accepts all mobile operator prefixes 030x-035x", () => {
    for (const p of ["0300", "0312", "0321", "0333", "0345", "0355"]) {
      expect(normalizePkPhone(`${p}1234567`).ok).toBe(true);
    }
  });

  const invalid: [string, RegExp][] = [
    ["", /required/],
    ["   ", /required/],
    ["0300123456", /mobile number/], // one digit short
    ["030012345678", /mobile number/], // one digit too many
    ["0421234567", /mobile number/], // Lahore landline
    ["0370 1234567", /mobile number/], // not a real operator range
    ["+44 7700 900123", /Only Pakistani/],
    ["0300-123456a", /mobile number/],
    ["call me", /mobile number/],
  ];
  for (const [input, error] of invalid) {
    it(`rejects "${input}"`, () => {
      const result = normalizePkPhone(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(error);
    });
  }
});

describe("phone formatting", () => {
  it("formats for display", () => expect(formatPkPhone("+923001234567")).toBe("0300-1234567"));
  it("formats for wa.me", () => expect(waNumber("+923001234567")).toBe("923001234567"));
});
