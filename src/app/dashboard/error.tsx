"use client";
/** Shown if a dashboard page crashes (e.g. the database is unreachable). */
import { Button } from "@/components/ui";

export default function DashboardError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="rounded-xl bg-white p-6 text-center ring-1 ring-red-200">
      <p className="font-medium text-red-800">Something went wrong loading this page.</p>
      <p className="mt-1 text-sm text-slate-500">Please check your internet connection and try again.</p>
      <Button className="mt-4" onClick={() => reset()}>
        Try again
      </Button>
    </div>
  );
}
