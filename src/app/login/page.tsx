import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Card } from "@/components/ui";
import { getCurrentSession } from "@/lib/auth/current";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in – Bookings & Reminders" };

export default async function LoginPage() {
  // Already logged in? Go straight to today's bookings.
  if (await getCurrentSession()) redirect("/dashboard");

  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center px-4 py-12">
      <div className="mb-6 text-center">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-700 text-2xl text-white">
          ✓
        </div>
        <h1 className="text-2xl font-semibold">Bookings &amp; Reminders</h1>
        <p className="mt-1 text-sm text-slate-500">Staff sign in</p>
      </div>
      <Card>
        <LoginForm />
      </Card>
    </main>
  );
}
