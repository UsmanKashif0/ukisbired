"use server";
/** SERVER ACTIONS for the Employees page. Owner only: employees can't manage logins. */
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/lib/actions";
import { addEmployee, renameEmployee, resetEmployeePassword, setEmployeeActive } from "@/lib/auth/employees";
import { getDb } from "@/lib/db/client";

const uuid = z.string().uuid();
const refresh = () => revalidatePath("/dashboard/employees");
const OWNER_ONLY = { ownerOnly: true };

export async function addEmployeeAction(input: { name: string; email: string; password: string }) {
  return runAction(async ({ business }) => {
    const parsed = z.object({ name: z.string().max(200), email: z.string().max(200), password: z.string().max(300) }).parse(input);
    const row = await addEmployee(getDb(), business.id, parsed);
    refresh();
    return { id: row.id };
  }, OWNER_ONLY);
}

export async function setEmployeeActiveAction(userId: string, active: boolean) {
  return runAction(async ({ business }) => {
    const result = await setEmployeeActive(getDb(), business.id, uuid.parse(userId), Boolean(active));
    refresh();
    return result;
  }, OWNER_ONLY);
}

export async function resetEmployeePasswordAction(userId: string, password: string) {
  return runAction(async ({ business }) => {
    await resetEmployeePassword(getDb(), business.id, uuid.parse(userId), z.string().max(300).parse(password));
    refresh();
    return null;
  }, OWNER_ONLY);
}

export async function renameEmployeeAction(userId: string, name: string) {
  return runAction(async ({ business }) => {
    await renameEmployee(getDb(), business.id, uuid.parse(userId), z.string().max(200).parse(name));
    refresh();
    return null;
  }, OWNER_ONLY);
}
