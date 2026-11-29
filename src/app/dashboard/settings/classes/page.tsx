/** CLASS TIMETABLE: add weekly class sessions. Each class is managed from the Classes tab. */
import Link from "next/link";
import { BackLink } from "@/components/back-link";
import { Card, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { getCatalog } from "@/lib/dashboard/queries";
import { localToday } from "@/lib/time";
import { AddClassesForm } from "./add-classes-form";

export default async function ClassTimetablePage() {
  const { business } = await requireAdmin();
  const catalog = await getCatalog(getDb(), business.id);
  const classes = catalog.services
    .filter((s) => s.kind === "class")
    .map((s) => ({ id: s.id, name: s.name, defaultCapacity: s.defaultCapacity, resourceIds: s.resourceIds }));

  return (
    <>
      <BackLink href="/dashboard/settings" label="Settings" />
      <PageTitle title="Class timetable" subtitle="Add classes that repeat every week" />
      <Card>
        <AddClassesForm classes={classes} trainers={catalog.resources.map((r) => ({ id: r.id, name: r.name }))} today={localToday(business.timezone)} />
      </Card>
      <p className="mt-4 text-sm text-slate-500">
        To change a class&apos;s size or cancel it, open it from the{" "}
        <Link href="/dashboard/classes" className="font-medium text-teal-700 underline">
          Classes
        </Link>{" "}
        tab.
      </p>
    </>
  );
}
