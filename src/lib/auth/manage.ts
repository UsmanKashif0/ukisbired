/**
 * Managing logins from the command line (there's one login per business and
 * no "forgot password" email, so the operator resets passwords).
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/lib/db/client";
import { adminSessions, adminUsers } from "@/lib/db/schema";
import { hashPassword } from "./password";

/** Sets a new password and logs that login out on every device. */
export async function setAdminPassword(db: Db, email: string, newPassword: string) {
  const clean = email.trim().toLowerCase();
  if (newPassword.length < 8) throw new Error("The password must be at least 8 characters");
  const passwordHash = await hashPassword(newPassword);
  return db.transaction(async (tx) => {
    const [admin] = await tx.update(adminUsers).set({ passwordHash }).where(eq(adminUsers.email, clean)).returning();
    if (!admin) throw new Error(`No login found for ${clean}`);
    await tx.delete(adminSessions).where(eq(adminSessions.adminUserId, admin.id));
    return admin;
  });
}
