/**
 * Pakistani mobile phone numbers: validate and normalize.
 *
 * Customers type their number in many ways:
 *   0300-1234567   0300 1234567   03001234567
 *   +92 300 1234567   +923001234567   0092 300 1234567   923001234567
 *   300 1234567
 *
 * We store ONE standard format in the database: "+923001234567" (called E.164,
 * the international standard). That way the same customer is always found by
 * the same number, no matter how it was typed.
 *
 * We only accept MOBILE numbers (they start with 3 after the country code),
 * because reminders go by WhatsApp/SMS, which landlines can't receive.
 */

export type PhoneResult =
  | { ok: true; e164: string }
  | { ok: false; error: string };

/** A Pakistani mobile is "3" + operator digit (0-5) + 8 more digits = 10 digits. */
const PK_MOBILE = /^3[0-5]\d{8}$/;

export const PHONE_HELP = "Please enter a Pakistani mobile number, e.g. 0300-1234567";

/** Turns anything the user typed into "+923XXXXXXXXX", or explains what's wrong. */
export function normalizePkPhone(input: string): PhoneResult {
  if (typeof input !== "string" || input.trim() === "") {
    return { ok: false, error: "Phone number is required" };
  }

  // Keep a leading "+" (if any), then strip spaces, dashes, dots and brackets.
  const trimmed = input.trim();
  if (/[^\d\s\-+().]/.test(trimmed)) {
    return { ok: false, error: PHONE_HELP };
  }
  let digits = trimmed.replace(/\D/g, "");
  const hadPlus = trimmed.startsWith("+");

  // Remove the country code / trunk prefix in its various forms.
  if (hadPlus) {
    if (!digits.startsWith("92")) {
      return { ok: false, error: "Only Pakistani (+92) mobile numbers are supported" };
    }
    digits = digits.slice(2);
  } else if (digits.startsWith("0092")) {
    digits = digits.slice(4);
  } else if (digits.startsWith("92") && digits.length === 12) {
    digits = digits.slice(2);
  } else if (digits.startsWith("0")) {
    digits = digits.slice(1);
  }

  if (!PK_MOBILE.test(digits)) {
    return { ok: false, error: PHONE_HELP };
  }
  return { ok: true, e164: `+92${digits}` };
}

/** "+923001234567" -> "0300-1234567" (the way people in Pakistan write it). */
export function formatPkPhone(e164: string): string {
  const local = e164.replace(/^\+92/, "0");
  return `${local.slice(0, 4)}-${local.slice(4)}`;
}

/** "+923001234567" -> "923001234567" (the format wa.me links need). */
export function waNumber(e164: string): string {
  return e164.replace(/^\+/, "");
}
