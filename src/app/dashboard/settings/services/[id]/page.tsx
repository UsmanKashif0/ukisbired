import { and, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { BackLink } from "@/components/back-link";
import { Card, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { getDb } from "@/lib/db/client";
import { services } from "@/lib/db/schema";
import { ServiceForm } from "../service-form";

export default async function EditServicePage({ params }: PageProps<"/dashboard/settings/services/[id]">) {
  const { business } = await requireAdmin();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const [s] = await getDb().select().from(services).where(and(eq(services.id, id), eq(services.businessId, business.id)));
  if (!s) notFound();

  return (
    <>
      <BackLink href="/dashboard/settings/services" label="Services" />
      <PageTitle title={s.name} subtitle={s.kind === "class" ? "Group class" : "One customer at a time"} />
      <Card>
        <ServiceForm
          id={s.id}
          initial={{
            name: s.name,
            kind: s.kind,
            durationMinutes: s.durationMinutes,
            pricePkr: s.pricePkr?.toString() ?? "",
            defaultCapacity: s.defaultCapacity?.toString() ?? "",
            bookableOnline: s.bookableOnline,
            active: s.active,
          }}
        />
      </Card>
    </>
  );
}
