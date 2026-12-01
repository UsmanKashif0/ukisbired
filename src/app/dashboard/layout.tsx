/**
 * The frame around every staff page: header with the business name,
 * page content, and the bottom tab bar.
 */
import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { BottomNav } from "@/components/bottom-nav";
import { requireAdmin } from "@/lib/auth/current";
import { logoutAction } from "./actions";

export const metadata: Metadata = { title: "Dashboard – Bookings & Reminders" };

export default async function DashboardLayout({ children }: { children: ReactNode }) {
  const { business, admin } = await requireAdmin();
  const owner = admin.role === "owner";

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b print:hidden border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-12 max-w-3xl items-center justify-between px-4">
          <span className="truncate font-semibold text-slate-900">{business.name}</span>
          <div className="flex items-center">
            {owner ? (
              <>
                <Link href="/dashboard/reports" aria-label="Reports" className="flex min-h-11 items-center px-2 text-sm text-slate-600 hover:text-slate-900">
                  📊<span className="ml-1 hidden sm:inline">Reports</span>
                </Link>
                <Link href="/dashboard/employees" aria-label="Employees" className="flex min-h-11 items-center px-2 text-sm text-slate-600 hover:text-slate-900">
                  👥<span className="ml-1 hidden sm:inline">Employees</span>
                </Link>
                <Link href="/dashboard/settings" aria-label="Settings" className="flex min-h-11 items-center px-2 text-sm text-slate-600 hover:text-slate-900">
                  ⚙<span className="ml-1 hidden sm:inline">Settings</span>
                </Link>
              </>
            ) : (
              <span className="max-w-32 truncate px-2 text-sm text-slate-500">{admin.name ?? admin.email}</span>
            )}
            <form action={logoutAction}>
              <button type="submit" className="min-h-11 px-2 text-sm text-slate-500 hover:text-slate-800">
                Log out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-4 pb-24">{children}</main>
      <BottomNav />
    </div>
  );
}
