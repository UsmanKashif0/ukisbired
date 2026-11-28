/**
 * Creating a new business (a new client) with sensible defaults:
 * the business row, its ONE admin login, default reminder rules and
 * default message templates. Used by the demo seed and, later, by the
 * "add a new business" script.
 */
import { hashPassword } from "@/lib/auth/password";
import type { Db } from "@/lib/db/client";
import { adminUsers, businesses, messageTemplates, reminderRules } from "@/lib/db/schema";
import { DEFAULT_REMINDER_RULES, DEFAULT_TEMPLATES } from "@/lib/messaging/default-templates";

export interface NewBusinessInput {
  slug: string;
  name: string;
  type: "clinic" | "salon" | "gym";
  phone?: string;
  address?: string;
  adminEmail: string;
  adminPassword: string;
}

export async function createBusinessWithDefaults(db: Db, input: NewBusinessInput) {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(input.slug)) {
    throw new Error("Slug must be lowercase letters, numbers and dashes, e.g. glow-salon");
  }
  const passwordHash = await hashPassword(input.adminPassword);

  // A transaction: either everything below is saved, or nothing is.
  return db.transaction(async (tx) => {
    const [business] = await tx
      .insert(businesses)
      .values({
        slug: input.slug,
        name: input.name,
        type: input.type,
        phone: input.phone,
        address: input.address,
      })
      .returning();

    await tx.insert(adminUsers).values({
      businessId: business.id,
      email: input.adminEmail.trim().toLowerCase(),
      passwordHash,
    });

    await tx
      .insert(reminderRules)
      .values(DEFAULT_REMINDER_RULES.map((r) => ({ ...r, businessId: business.id })));

    await tx.insert(messageTemplates).values(
      Object.entries(DEFAULT_TEMPLATES).map(([key, body]) => ({
        businessId: business.id,
        key,
        body,
      })),
    );

    return business;
  });
}
