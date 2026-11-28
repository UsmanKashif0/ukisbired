/**
 * Postgres error codes we care about. Drizzle wraps the original database
 * error, so we look in both places.
 */
export const PG_EXCLUSION_VIOLATION = "23P01"; // our "no overlapping bookings" rule
export const PG_UNIQUE_VIOLATION = "23505";

export function pgErrorCode(err: unknown): string | undefined {
  const e = err as { code?: unknown; cause?: { code?: unknown } } | null;
  const code = e?.cause?.code ?? e?.code;
  return typeof code === "string" ? code : undefined;
}
