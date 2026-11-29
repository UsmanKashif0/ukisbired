/** Operator tools: creating a business (with friendly checks) and resetting a password. */
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { setAdminPassword } from "@/lib/auth/manage";
import { login } from "@/lib/auth/login";
import { createSession, findSession } from "@/lib/auth/session";
import { createBusinessWithDefaults, type NewBusinessInput } from "@/lib/business/setup";
import { adminUsers } from "@/lib/db/schema";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

const base: NewBusinessInput = {
  name: "Glow Salon",
  type: "salon",
  slug: "glow-salon",
  adminEmail: "Owner@GlowSalon.pk",
  adminPassword: "password123",
};

describe("creating a business", () => {
  it("creates it with a lower-cased login email", async () => {
    const b = await createBusinessWithDefaults(testDb, base);
    const [admin] = await testDb.select().from(adminUsers).where(eq(adminUsers.businessId, b.id));
    expect(admin.email).toBe("owner@glowsalon.pk");
  });

  it("explains problems in plain words", async () => {
    await createBusinessWithDefaults(testDb, base);
    await expect(createBusinessWithDefaults(testDb, { ...base, adminEmail: "x@y.pk" })).rejects.toThrow(/link name "glow-salon" is already used/);
    await expect(createBusinessWithDefaults(testDb, { ...base, slug: "glow-2" })).rejects.toThrow(/owner@glowsalon\.pk already has a login/);
    await expect(createBusinessWithDefaults(testDb, { ...base, slug: "a", adminEmail: "not-an-email" })).rejects.toThrow(/valid login email/);
    await expect(createBusinessWithDefaults(testDb, { ...base, slug: "b", adminEmail: "b@b.pk", adminPassword: "short" })).rejects.toThrow(/at least 8/);
    await expect(createBusinessWithDefaults(testDb, { ...base, slug: "c", adminEmail: "c@c.pk", name: " " })).rejects.toThrow(/name/);
    await expect(
      createBusinessWithDefaults(testDb, { ...base, slug: "d", adminEmail: "d@d.pk", type: "spa" as NewBusinessInput["type"] }),
    ).rejects.toThrow(/Type must be one of/);
  });
});

describe("resetting a password", () => {
  it("sets the new password and logs the owner out everywhere", async () => {
    const b = await createBusinessWithDefaults(testDb, base);
    const [admin] = await testDb.select().from(adminUsers).where(eq(adminUsers.businessId, b.id));
    const { token } = await createSession(testDb, admin.id);

    await setAdminPassword(testDb, " OWNER@glowsalon.pk ", "brand-new-pass");
    expect(await findSession(testDb, token)).toBeNull(); // old phone is logged out
    expect((await login(testDb, { email: "owner@glowsalon.pk", password: "password123", ip: "1.1.1.1" })).ok).toBe(false);
    expect((await login(testDb, { email: "owner@glowsalon.pk", password: "brand-new-pass", ip: "1.1.1.1" })).ok).toBe(true);
  });

  it("refuses unknown emails and short passwords", async () => {
    await createBusinessWithDefaults(testDb, base);
    await expect(setAdminPassword(testDb, "nobody@x.pk", "long-enough-1")).rejects.toThrow(/No login found/);
    await expect(setAdminPassword(testDb, "owner@glowsalon.pk", "short")).rejects.toThrow(/at least 8/);
  });
});
