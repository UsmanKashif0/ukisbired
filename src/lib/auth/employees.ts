/**
 * EMPLOYEES: the owner creates a login for each employee (e.g. the
 * receptionist). Employees can do the front-desk work – check members in,
 * add members, record payments and renewals, book personal training – but
 * not Settings, Reports, Finance, discounts or voiding payments.
 *
 * Logins are switched off, never deleted, so history stays honest. Switching
 * one off, or setting a new password, signs that person out everywhere at once.
 */
import { and, asc, desc, eq } from "drizzle-orm";
import type { Db, DbOrTx } from "@/lib/db/client";
import { adminSessions, adminUsers } from "@/lib/db/schema";
import { SettingsError } from "@/lib/settings/errors";
import { hashPassword } from "./password";

export const MIN_PASSWORD_LENGTH = 8;

export interface EmployeeInput {
  name: string;
  email: string;
  password: string;
}

function cleanName(name: string) {
  const clean = (name ?? "").trim().replace(/\s+/g, " ");
  if (clean.length < 2 || clean.length > 60) throw new SettingsError("Please enter the employee's name (2–60 characters)");
  return clean;
}

function checkPassword(password: string) {
  if ((password ?? "").length < MIN_PASSWORD_LENGTH) throw new SettingsError(`The password must be at least ${MIN_PASSWORD_LENGTH} characters`);
  if (password.length > 200) throw new SettingsError("The password is too long");
}

/** Everyone who can log in to this gym: the owner first, then employees (newest first). */
export async function listLogins(db: DbOrTx, businessId: string) {
  return db
    .select({
      id: adminUsers.id,
      name: adminUsers.name,
      email: adminUsers.email,
      role: adminUsers.role,
      active: adminUsers.active,
      lastLoginAt: adminUsers.lastLoginAt,
      createdAt: adminUsers.createdAt,
    })
    .from(adminUsers)
    .where(eq(adminUsers.businessId, businessId))
    .orderBy(asc(adminUsers.role), desc(adminUsers.createdAt));
}

/** Creates an employee login. The owner tells the employee their email and password. */
export async function addEmployee(db: DbOrTx, businessId: string, input: EmployeeInput) {
  const name = cleanName(input.name);
  const email = (input.email ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 120) throw new SettingsError("Please enter a valid email for their login");
  checkPassword(input.password);
  const [taken] = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.email, email));
  if (taken) throw new SettingsError(`${email} already has a login`);
  const [row] = await db
    .insert(adminUsers)
    .values({ businessId, name, email, role: "staff", passwordHash: await hashPassword(input.password) })
    .returning({ id: adminUsers.id, name: adminUsers.name, email: adminUsers.email });
  return row;
}

/** An employee login of THIS gym (never the owner's). */
async function ownEmployee(db: DbOrTx, businessId: string, userId: string) {
  const [row] = await db
    .select()
    .from(adminUsers)
    .where(and(eq(adminUsers.id, userId), eq(adminUsers.businessId, businessId)));
  if (!row) throw new SettingsError("Employee not found");
  if (row.role !== "staff") throw new SettingsError("The owner's login can't be changed here");
  return row;
}

/** Switches an employee's login off (signs them out everywhere) or back on. */
export async function setEmployeeActive(db: Db, businessId: string, userId: string, active: boolean) {
  await ownEmployee(db, businessId, userId);
  return db.transaction(async (tx) => {
    await tx.update(adminUsers).set({ active }).where(eq(adminUsers.id, userId));
    if (!active) await tx.delete(adminSessions).where(eq(adminSessions.adminUserId, userId));
    return { active };
  });
}

/** Sets a new password for an employee (e.g. they forgot it) and signs them out everywhere. */
export async function resetEmployeePassword(db: Db, businessId: string, userId: string, password: string) {
  await ownEmployee(db, businessId, userId);
  checkPassword(password);
  const passwordHash = await hashPassword(password);
  return db.transaction(async (tx) => {
    await tx.update(adminUsers).set({ passwordHash }).where(eq(adminUsers.id, userId));
    await tx.delete(adminSessions).where(eq(adminSessions.adminUserId, userId));
    return null;
  });
}

/** Renames an employee. */
export async function renameEmployee(db: DbOrTx, businessId: string, userId: string, name: string) {
  await ownEmployee(db, businessId, userId);
  await db.update(adminUsers).set({ name: cleanName(name) }).where(eq(adminUsers.id, userId));
  return null;
}
