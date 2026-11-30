/**
 * Creating a new business (a new client) with sensible defaults:
 * the business row, its ONE admin login, default reminder rules, default
 * message templates and three starter membership plans (Monthly, 3 Months
 * and Yearly – the owner sets the prices in Settings → Membership plans). Used by the demo seed and, later, by the
 * "add a new business" script.
 */
import { eq } from "drizzle-orm";
import { hashPassword } from "@/lib/auth/password";
import type { Db } from "@/lib/db/client";
import { adminUsers, businesses, membershipPlans, messageTemplates, reminderRules } from "@/lib/db/schema";
import { DEFAULT_REMINDER_RULES, DEFAULT_TEMPLATES } from "@/lib/messaging/default-templates";

export interface NewBusinessInput {
  slug: string;
  name: string;
  /** Only gyms are supported. */
  type?: "gym";
  phone?: string;
  address?: string;
  adminEmail: string;
  adminPassword: string;
}

export const BUSINESS_TYPES = ["gym"] as const;

/** Starter plans for a new gym. Prices are placeholders the owner changes. */
export const DEFAULT_PLANS = [
  { name: "Monthly", durationMonths: 1, pricePkr: 5000, sortOrder: 0 },
  { name: "3 Months", durationMonths: 3, pricePkr: 14000, sortOrder: 1 },
  { name: "Yearly", durationMonths: 12, pricePkr: 50000, sortOrder: 2 },
] as const;

/** Checks the details and explains any problem in plain words (throws an Error). */
export async function validateNewBusiness(db: Db, input: NewBusinessInput) {
  if (!input.name || input.name.trim().length < 2) throw new Error("Please give the business a name");
  if (input.type && !BUSINESS_TYPES.includes(input.type)) throw new Error(`Type must be one of: ${BUSINESS_TYPES.join(", ")}`);
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(input.slug) || input.slug.length > 40) {
    throw new Error("The link name must be lowercase letters, numbers and dashes, e.g. iron-fitness");
  }
  const email = input.adminEmail.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error("Please enter a valid login email");
  if (input.adminPassword.length < 8) throw new Error("The password must be at least 8 characters");
  const [slugTaken] = await db.select({ id: businesses.id }).from(businesses).where(eq(businesses.slug, input.slug));
  if (slugTaken) throw new Error(`The link name "${input.slug}" is already used by another business`);
  const [emailTaken] = await db.select({ id: adminUsers.id }).from(adminUsers).where(eq(adminUsers.email, email));
  if (emailTaken) throw new Error(`The email ${email} already has a login`);
}

export async function createBusinessWithDefaults(db: Db, input: NewBusinessInput) {
  await validateNewBusiness(db, input);
  const passwordHash = await hashPassword(input.adminPassword);

  // A transaction: either everything below is saved, or nothing is.
  return db.transaction(async (tx) => {
    const [business] = await tx
      .insert(businesses)
      .values({
        slug: input.slug,
        name: input.name.trim(),
        type: "gym",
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

    await tx.insert(membershipPlans).values(DEFAULT_PLANS.map((p) => ({ ...p, businessId: business.id })));

    return business;
  });
}
