/** CUSTOMERS: search by phone (any format, even partial) or name. */
import Link from "next/link";
import { NoShowFlag } from "@/components/status-badge";
import { EmptyState, LinkButton, PageTitle, buttonClass, inputClass } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { searchCustomers } from "@/lib/dashboard/queries";
import { phoneDisplay } from "@/lib/format";
import { formatLocalDate } from "@/lib/time";

export default async function CustomersPage({ searchParams }: PageProps<"/dashboard/customers">) {
  const { business } = await requireAdmin();
  const params = await searchParams;
  const q = typeof params.q === "string" ? params.q.slice(0, 50) : "";
  const results = await searchCustomers(getDb(), business.id, q);

  return (
    <>
      <PageTitle
        title="Customers"
        subtitle={q ? `Results for “${q}”` : "Recently added"}
        action={<LinkButton href="/dashboard/members/new">+ Add member</LinkButton>}
      />

      {/* A normal GET form: works even before JavaScript loads */}
      <form action="/dashboard/customers" className="mb-4 flex gap-2">
        <input
          name="q"
          type="search"
          inputMode="search"
          defaultValue={q}
          placeholder="Phone or name, e.g. 0300 123"
          aria-label="Search customers"
          className={inputClass}
        />
        <button type="submit" className={buttonClass("primary", "shrink-0")}>
          Search
        </button>
      </form>

      {results.length === 0 ? (
        <EmptyState title={q ? "No customers found" : "No customers yet"}>
          {q ? "Check the number, or add them with a new booking." : "Customers appear here after their first booking."}
        </EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">
          {results.map((c) => (
            <li key={c.id}>
              <Link href={`/dashboard/customers/${c.id}`} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate font-medium">{c.name}</span>
                    <NoShowFlag count={c.noShows} />
                  </div>
                  <div className="text-sm text-slate-500">
                    {phoneDisplay(c.phone)} · {c.totalBookings} booking{c.totalBookings === 1 ? "" : "s"}
                    {c.lastVisit && ` · last visit ${formatLocalDate(c.lastVisit, business.timezone)}`}
                  </div>
                </div>
                <span aria-hidden className="text-slate-400">
                  ›
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
