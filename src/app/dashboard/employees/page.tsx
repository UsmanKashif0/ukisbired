/**
 * EMPLOYEES (owner only): a login for each employee. Employees can check in,
 * add members, record payments and renewals, and book personal training –
 * but can't open Settings, Reports or Finance, change discounts or plans,
 * or void payments.
 */
import { Card, PageTitle } from "@/components/ui";
import { requireOwner } from "@/lib/auth/current";
import { listLogins } from "@/lib/auth/employees";
import { getDb } from "@/lib/db/client";
import { dateAndTime } from "@/lib/format";
import { AddEmployeeForm, EmployeeRow } from "./employee-forms";

export default async function EmployeesPage() {
  const { business, admin } = await requireOwner();
  const logins = await listLogins(getDb(), business.id);
  const owner = logins.find((l) => l.role === "owner");
  const employees = logins.filter((l) => l.role === "staff");
  const lastSeen = (d: Date | null) => (d ? `last signed in ${dateAndTime(d, business.timezone)}` : "hasn't signed in yet");

  return (
    <>
      <PageTitle title="Employees" subtitle="Give each employee their own login." />

      <Card className="mb-4">
        <h2 className="mb-2 font-semibold">What employees can do</h2>
        <ul className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-2">
          <li className="text-emerald-800">✓ Check members in</li>
          <li className="text-emerald-800">✓ Add members</li>
          <li className="text-emerald-800">✓ Record payments and renewals</li>
          <li className="text-emerald-800">✓ Book personal training</li>
          <li className="text-slate-500">✕ Settings, plans, fees and tax</li>
          <li className="text-slate-500">✕ Reports and finances</li>
          <li className="text-slate-500">✕ Give or change discounts</li>
          <li className="text-slate-500">✕ Void payments or delete member data</li>
        </ul>
      </Card>

      <ul className="mb-6 divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">
        {owner && (
          <li className="px-4 py-3">
            <div className="font-medium">
              {owner.name ?? "Owner"} <span className="ml-1 rounded-full bg-teal-50 px-2 py-0.5 text-xs text-teal-800">Owner</span>
              {owner.id === admin.id && <span className="ml-1 text-xs text-slate-500">(you)</span>}
            </div>
            <div className="text-sm text-slate-500">
              {owner.email} · {lastSeen(owner.lastLoginAt)}
            </div>
          </li>
        )}
        {employees.map((e) => (
          <EmployeeRow
            key={e.id}
            employee={{ id: e.id, name: e.name ?? e.email, email: e.email, active: e.active, lastSeen: lastSeen(e.lastLoginAt) }}
          />
        ))}
        {employees.length === 0 && <li className="px-4 py-3 text-sm text-slate-500">No employee logins yet.</li>}
      </ul>

      <Card>
        <h2 className="mb-3 font-semibold">Add an employee</h2>
        <AddEmployeeForm />
      </Card>
    </>
  );
}
