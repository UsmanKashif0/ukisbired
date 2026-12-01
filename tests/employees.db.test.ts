/** Employee logins: creating, signing in, switching off, new passwords, and the one-owner rule. */
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { addEmployee, listLogins, renameEmployee, resetEmployeePassword, setEmployeeActive } from "@/lib/auth/employees";
import { login } from "@/lib/auth/login";
import { findSession } from "@/lib/auth/session";
import { adminSessions, adminUsers } from "@/lib/db/schema";
import { migrateTestDb, resetDb, testDb, testSql } from "./helpers/db";
import { makeBusiness } from "./helpers/fixtures";

beforeAll(() => migrateTestDb());
beforeEach(() => resetDb());
afterAll(() => testSql.end());

const NOW = new Date("2026-12-01T05:00:00Z");
let ip = 0;
/** A fresh IP per sign-in so the login rate limit doesn't interfere. */
const signIn = (email: string, password: string) => login(testDb, { email, password, ip: `10.0.0.${++ip}` }, NOW);

async function setup() {
  const business = await makeBusiness();
  const ahmed = await addEmployee(testDb, business.id, { name: " Ahmed  (front desk) ", email: "Ahmed@Gmail.com", password: "desk12345" });
  return { business, ahmed };
}

describe("adding employees", () => {
  it("creates an employee login that can sign in, with the employee role", async () => {
    const { business, ahmed } = await setup();
    expect(ahmed).toMatchObject({ name: "Ahmed (front desk)", email: "ahmed@gmail.com" });
    const result = await signIn("ahmed@gmail.com", "desk12345");
    expect(result.ok).toBe(true);
    const session = await findSession(testDb, result.ok ? result.token : "", NOW);
    expect(session).toMatchObject({ admin: { role: "staff", name: "Ahmed (front desk)" }, business: { id: business.id } });

    const logins = await listLogins(testDb, business.id);
    expect(logins.map((l) => l.role)).toEqual(["owner", "staff"]);
    expect(logins[1].lastLoginAt).toEqual(NOW);
  });

  it("explains problems in plain words", async () => {
    const { business } = await setup();
    const add = (name: string, email: string, password: string) => addEmployee(testDb, business.id, { name, email, password });
    await expect(add("A", "a@b.pk", "password1")).rejects.toThrow(/employee's name/);
    await expect(add("Sara", "not-an-email", "password1")).rejects.toThrow(/valid email/);
    await expect(add("Sara", "sara@b.pk", "short")).rejects.toThrow(/at least 8/);
    await expect(add("Ahmed 2", "AHMED@gmail.com", "password1")).rejects.toThrow(/already has a login/);
    // The owner's email can't be reused either (emails are unique across all gyms).
    const [owner] = await testDb.select().from(adminUsers).where(and(eq(adminUsers.businessId, business.id), eq(adminUsers.role, "owner")));
    await expect(add("Copy", owner.email, "password1")).rejects.toThrow(/already has a login/);
  });
});

describe("switching a login off", () => {
  it("signs them out at once and stops them signing in, until switched back on", async () => {
    const { business, ahmed } = await setup();
    const first = await signIn("ahmed@gmail.com", "desk12345");
    const token = first.ok ? first.token : "";
    expect(await findSession(testDb, token, NOW)).not.toBeNull();

    await setEmployeeActive(testDb, business.id, ahmed.id, false);
    expect(await findSession(testDb, token, NOW)).toBeNull();
    expect(await testDb.select().from(adminSessions).where(eq(adminSessions.adminUserId, ahmed.id))).toHaveLength(0);
    expect(await signIn("ahmed@gmail.com", "desk12345")).toEqual({ ok: false, error: "This login has been switched off. Please ask the gym owner." });
    // A wrong password still gets the usual message (so guessers learn nothing).
    expect(await signIn("ahmed@gmail.com", "wrong-pass")).toEqual({ ok: false, error: "Incorrect email or password" });

    await setEmployeeActive(testDb, business.id, ahmed.id, true);
    expect((await signIn("ahmed@gmail.com", "desk12345")).ok).toBe(true);
  });

  it("a session left over from before is refused if the login is switched off", async () => {
    const { business, ahmed } = await setup();
    const first = await signIn("ahmed@gmail.com", "desk12345");
    // Switched off directly in the database (e.g. by a script), sessions not cleared:
    await testDb.update(adminUsers).set({ active: false }).where(eq(adminUsers.id, ahmed.id));
    expect(await findSession(testDb, first.ok ? first.token : "", NOW)).toBeNull();
    expect(business).toBeTruthy();
  });
});

describe("new password", () => {
  it("replaces the old one and signs them out everywhere", async () => {
    const { business, ahmed } = await setup();
    const first = await signIn("ahmed@gmail.com", "desk12345");
    await resetEmployeePassword(testDb, business.id, ahmed.id, "newdesk678");
    expect(await findSession(testDb, first.ok ? first.token : "", NOW)).toBeNull();
    expect((await signIn("ahmed@gmail.com", "desk12345")).ok).toBe(false);
    expect((await signIn("ahmed@gmail.com", "newdesk678")).ok).toBe(true);
    await expect(resetEmployeePassword(testDb, business.id, ahmed.id, "short")).rejects.toThrow(/at least 8/);
  });
});

describe("limits", () => {
  it("the owner's login can't be switched off or changed from the Employees page", async () => {
    const { business } = await setup();
    const [owner] = await testDb.select().from(adminUsers).where(and(eq(adminUsers.businessId, business.id), eq(adminUsers.role, "owner")));
    await expect(setEmployeeActive(testDb, business.id, owner.id, false)).rejects.toThrow(/owner's login/);
    await expect(resetEmployeePassword(testDb, business.id, owner.id, "password123")).rejects.toThrow(/owner's login/);
    await expect(renameEmployee(testDb, business.id, owner.id, "Boss")).rejects.toThrow(/owner's login/);
  });

  it("another gym's owner can't touch your employees", async () => {
    const { ahmed } = await setup();
    const other = await makeBusiness();
    await expect(setEmployeeActive(testDb, other.id, ahmed.id, false)).rejects.toThrow(/not found/);
    await expect(resetEmployeePassword(testDb, other.id, ahmed.id, "password123")).rejects.toThrow(/not found/);
  });

  it("the database allows only one owner per gym", async () => {
    const { business, ahmed } = await setup();
    await expect(testDb.update(adminUsers).set({ role: "owner" }).where(eq(adminUsers.id, ahmed.id))).rejects.toThrow();
    expect(business).toBeTruthy();
  });

  it("renaming works and is checked", async () => {
    const { business, ahmed } = await setup();
    await renameEmployee(testDb, business.id, ahmed.id, "Ahmed Raza");
    expect((await listLogins(testDb, business.id))[1].name).toBe("Ahmed Raza");
    await expect(renameEmployee(testDb, business.id, ahmed.id, "")).rejects.toThrow(/employee's name/);
  });
});
