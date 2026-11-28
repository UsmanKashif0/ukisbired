/**
 * Password hashing with scrypt (built into Node.js – no extra library).
 *
 * We never store the real password. We store "scrypt$<salt>$<hash>". To check
 * a login we hash what was typed with the same salt and compare.
 * scrypt is deliberately slow, which makes guessing passwords expensive.
 */
import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";

const scryptAsync = promisify(scrypt) as (pw: string, salt: Buffer, len: number) => Promise<Buffer>;
const KEY_LENGTH = 64;

export async function hashPassword(password: string): Promise<string> {
  if (password.length < 8) throw new Error("Password must be at least 8 characters");
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, KEY_LENGTH);
  return `scrypt$${salt.toString("base64")}$${hash.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = await scryptAsync(password, Buffer.from(saltB64, "base64"), expected.length);
  // timingSafeEqual: the comparison takes the same time however many bytes
  // match, so attackers can't learn anything from response times.
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}
