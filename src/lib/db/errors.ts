/**
 * Postgres error codes we care about. Drizzle wraps the original database
 * error, so we look in both places.
 */
export const PG_EXCLUSION_VIOLATION = "23P01"; // our "no overlapping bookings" rule
export const PG_UNIQUE_VIOLATION = "23505";
/**
 * When two people book the same slot at the same instant, Postgres sometimes
 * stops one of them with "deadlock detected" (each was waiting for the other)
 * instead of the overlap error. It's harmless: just retry with fresh data.
 */
export const PG_DEADLOCK = "40P01";
export const PG_SERIALIZATION_FAILURE = "40001";

export function pgErrorCode(err: unknown): string | undefined {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.cause?.code ?? e?.code;
  return typeof code === "string" ? code : undefined;
}
