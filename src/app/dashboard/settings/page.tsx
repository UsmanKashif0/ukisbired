/** SETTINGS menu (for the owner). */
import Link from "next/link";
import { ShareLink } from "@/components/share-link";
import { Card, PageTitle } from "@/components/ui";
import { env } from "@/lib/env";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { getCatalog } from "@/lib/dashboard/queries";
import { listPlans } from "@/lib/members/memberships";
import { listUpcomingTimeOff } from "@/lib/settings/time-off";

export default async function SettingsPage() {
  const { business } = await requireAdmin();
  const db = getDb();
  const [catalog, offs, plans] = await Promise.all([
    getCatalog(db, business.id),
    listUpcomingTimeOff(db, business.id),
    listPlans(db, business.id, { activeOnly: true }),
  ]);
  const hasClasses = true; // gyms always have a class timetable

  const items = [
    { href: "/dashboard/settings/business", title: "Business details", text: "Name, phone, address and online booking rules" },
    { href: "/dashboard/settings/plans", title: "Membership plans", text: plans.length ? plans.map((p) => p.name).join(", ") : "No plans yet" },
    { href: "/dashboard/settings/staff", title: "Staff & working hours", text: `${catalog.resources.length} active staff` },
    { href: "/dashboard/settings/services", title: "Services", text: `${catalog.services.length} active services` },
    {
      href: "/dashboard/settings/messages",
      title: "Messages & reminders",
      text: business.messagingMode === "automated" ? "Automatic sending" : "Click-to-send on WhatsApp",
    },
    { href: "/dashboard/settings/time-off", title: "Time off & holidays", text: offs.length ? `${offs.length} upcoming` : "Leave, Eid, public holidays" },
    ...(hasClasses ? [{ href: "/dashboard/settings/classes", title: "Class timetable", text: "Add weekly classes" }] : []),
  ];

  return (
    <>
      <PageTitle title="Settings" subtitle={business.name} />
      <Card className="mb-4">
        <h2 className="mb-2 font-semibold">Your online booking link</h2>
        <ShareLink url={`${env().APP_URL.replace(/\/$/, "")}/book/${business.slug}`} businessName={business.name} />
      </Card>
      <ul className="divide-y divide-slate-100 rounded-xl bg-white ring-1 ring-slate-200">
        {items.map((i) => (
          <li key={i.href}>
            <Link href={i.href} className="flex items-center gap-3 px-4 py-4">
              <div className="flex-1">
                <div className="font-medium">{i.title}</div>
                <div className="text-sm text-slate-500">{i.text}</div>
              </div>
              <span aria-hidden className="text-slate-400">›</span>
            </Link>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-sm text-slate-500">
        The link name <span className="font-mono">{business.slug}</span> can&apos;t be changed here, so links you&apos;ve already shared keep
        working.
      </p>
    </>
  );
}
