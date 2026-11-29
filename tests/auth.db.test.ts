/** Login, sessions and rate limiting. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { login } from "@/lib/auth/login";
import { SESSION_DAYS, createSession, deleteSession, findSession } from "@/lib/auth/session";
import { adminSessions, adminUsers } from "@/lib/db/schema";
import { hitRateLimit } from "@/lib/security/rate-limit";
import { randomToken, sha256 } from "@/lib/security/tokens";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T05:00:00Z");

async function adminFor(businessId: string) {
  const [admin] = await testDb.select().from(adminUsers).where(eq(adminUsers.businessId, businessId));
  return admin;
}

describe("tokens", () => {
  it("are long, random and URL-safe", () => {
    const a = randomToken();
    const b = randomToken();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/); // 32 bytes in base64url
  });
  it("hash consistently", () => expect(sha256("abc")).toBe(sha256("abc")));
});

describe("sessions", () => {
  it("finds the business for a valid token and stores only a hash", async () => {
    const business = await makeBusiness("salon");
    const admin = await adminFor(business.id);
    const { token, expiresAt } = await createSession(testDb, admin.id, NOW);
    expect(expiresAt.getTime() - NOW.getTime()).toBe(SESSION_DAYS * 86_400_000);

    const [row] = await testDb.select().from(adminSessions);
    expect(row.tokenHash).not.toBe(token);
    expect(row.tokenHash).toBe(sha256(token));

    const session = await findSession(testDb, token, NOW);
    expect(session?.business.id).toBe(business.id);
    expect(session?.admin.email).toBe(admin.email);
  });

  it("rejects unknown, empty, oversized and expired tokens", async () => {
    const business = await makeBusiness();
    const { token } = await createSession(testDb, (await adminFor(business.id)).id, NOW);
    expect(await findSession(testDb, undefined, NOW)).toBeNull();
    expect(await findSession(testDb, "nope", NOW)).toBeNull();
    expect(await findSession(testDb, "x".repeat(500), NOW)).toBeNull();
    const later = new Date(NOW.getTime() + (SESSION_DAYS + 1) * 86_400_000);
    expect(await findSession(testDb, token, later)).toBeNull();
  });

  it("logging out makes the token useless immediately", async () => {
    const business = await makeBusiness();
    const { token } = await createSession(testDb, (await adminFor(business.id)).id, NOW);
    await deleteSession(testDb, token);
    expect(await findSession(testDb, token, NOW)).toBeNull();
  });
});

describe("login", () => {
  it("logs in with the right password (email is case-insensitive)", async () => {
    const business = await makeBusiness();
    const admin = await adminFor(business.id);
    const result = await login(testDb, { email: admin.email.toUpperCase(), password: "password123", ip: "1.1.1.1" }, NOW);
    expect(result.ok).toBe(true);
    if (result.ok) expect((await findSession(testDb, result.token, NOW))?.business.id).toBe(business.id);
  });

  it("gives the same message for a wrong password and an unknown email", async () => {
    const business = await makeBusiness();
    const admin = await adminFor(business.id);
    const wrongPw = await login(testDb, { email: admin.email, password: "bad-password", ip: "1.1.1.1" }, NOW);
    const noUser = await login(testDb, { email: "nobody@example.test", password: "password123", ip: "1.1.1.1" }, NOW);
    expect(wrongPw).toEqual({ ok: false, error: "Incorrect email or password" });
    expect(noUser).toEqual({ ok: false, error: "Incorrect email or password" });
  });

  it("blocks password guessing after 10 tries for one email", async () => {
    const business = await makeBusiness();
    const admin = await adminFor(business.id);
    for (let i = 0; i < 10; i++) {
      await login(testDb, { email: admin.email, password: "guess" + i, ip: `9.9.9.${i}` }, NOW);
    }
    const blocked = await login(testDb, { email: admin.email, password: "password123", ip: "9.9.9.99" }, NOW);
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error).toMatch(/Too many attempts/);
    // 15 minutes later it works again
    const later = await login(testDb, { email: admin.email, password: "password123", ip: "9.9.9.99" }, new Date(NOW.getTime() + 16 * 60_000));
    expect(later.ok).toBe(true);
  });

  it("asks for both fields", async () => {
    expect(await login(testDb, { email: "", password: "", ip: "1.1.1.1" }, NOW)).toEqual({
      ok: false,
      error: "Please enter your email and password",
    });
  });
});

describe("rate limit counter", () => {
  it("counts within a window and resets in the next one", async () => {
    const key = "test:key";
    for (let i = 1; i <= 3; i++) expect((await hitRateLimit(testDb, key, 3, 60, NOW)).allowed).toBe(true);
    const fourth = await hitRateLimit(testDb, key, 3, 60, NOW);
    expect(fourth).toMatchObject({ allowed: false, count: 4 });
    expect(fourth.retryAfterSeconds).toBeGreaterThan(0);
    expect((await hitRateLimit(testDb, key, 3, 60, new Date(NOW.getTime() + 61_000))).allowed).toBe(true);
  });

  it("counts correctly under simultaneous requests", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => hitRateLimit(testDb, "burst", 5, 60, NOW)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
  });
});
