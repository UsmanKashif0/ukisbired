/**
 * Owner-only protection, checked straight from the source code so a future
 * change can't quietly drop it. (Hiding a button isn't enough: anyone can call
 * a server action or open a URL, so the server must refuse employees itself.)
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
function pagesUnder(dir: string): string[] {
  return readdirSync(join(process.cwd(), dir)).flatMap((name) => {
    const rel = `${dir}/${name}`;
    if (statSync(join(process.cwd(), rel)).isDirectory()) return pagesUnder(rel);
    return name === "page.tsx" ? [rel] : [];
  });
}
/** Each exported action's source text, by name. */
function actions(file: string) {
  const src = read(file);
  return Object.fromEntries(
    [...src.matchAll(/export async function (\w+)\(/g)].map((m, i, all) => [m[1], src.slice(m.index, all[i + 1]?.index ?? src.length)]),
  );
}

describe("owner-only pages", () => {
  const pages = [...pagesUnder("src/app/dashboard/settings"), ...pagesUnder("src/app/dashboard/employees"), "src/app/dashboard/reports/page.tsx"];
  it.each(pages)("%s checks for the owner", (page) => {
    expect(read(page)).toMatch(/await requireOwner\(\)/);
  });
});

describe("owner-only actions", () => {
  const ownerOnly: Record<string, string[] | "all"> = {
    "src/app/dashboard/settings/actions.ts": "all",
    "src/app/dashboard/employees/actions.ts": "all",
    "src/app/dashboard/reminders/actions.ts": ["saveTemplateAction", "resetTemplateAction", "setReminderTimesAction", "setMessagingModeAction", "deleteCustomerAction"],
    "src/app/dashboard/members/actions.ts": ["voidPaymentAction", "setMemberDiscountAction"],
  };
  // The front desk may still mark "customer told" on the Needs attention list.
  const allowedForEmployees = new Set(["dismissAttentionAction"]);

  for (const [file, names] of Object.entries(ownerOnly)) {
    const all = actions(file);
    const list = names === "all" ? Object.keys(all).filter((n) => !allowedForEmployees.has(n)) : names;
    it.each(list)(`${file.split("/").slice(-2).join("/")}: %s refuses employees`, (name) => {
      expect(all[name], `${name} not found`).toBeDefined();
      expect(all[name]).toMatch(/OWNER_ONLY\)/);
    });
  }

  it("employees can't change the discount when recording a payment", () => {
    expect(actions("src/app/dashboard/members/actions.ts").recordPaymentAction).toMatch(/admin\.role !== "owner" && parsed\.discount !== undefined/);
  });
});
