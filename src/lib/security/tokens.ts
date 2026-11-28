/**
 * Random secret tokens (for login cookies and customer links).
 *
 * - randomToken(): 32 random bytes = 256 bits. Guessing one is practically
 *   impossible (more combinations than atoms in the universe).
 * - sha256(): we store only the HASH of a token in the database. If someone
 *   ever read the database, they still couldn't use the tokens.
 */
import { createHash, randomBytes } from "node:crypto";

/** A URL-safe random token, e.g. "q3Vf...". */
export function randomToken(bytes = 32): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
