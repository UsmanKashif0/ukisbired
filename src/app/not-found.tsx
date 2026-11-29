/** Shown for any address that doesn't exist (e.g. a deleted booking or a mistyped link). */
import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-sm flex-1 flex-col items-center justify-center px-4 py-16 text-center">
      <p className="text-5xl">🔍</p>
      <h1 className="mt-4 text-xl font-semibold">Page not found</h1>
      <p className="mt-2 text-slate-500">This link may be mistyped, or the booking no longer exists.</p>
      <Link href="/dashboard" className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-teal-700 px-4 text-sm font-medium text-white">
        Go to today&apos;s bookings
      </Link>
    </main>
  );
}
