import { BackLink } from "@/components/back-link";
import { Card, PageTitle } from "@/components/ui";
import { requireOwner } from "@/lib/auth/current";
import { BusinessForm } from "./business-form";

export default async function BusinessSettingsPage() {
  const { business } = await requireOwner();
  return (
    <>
      <BackLink href="/dashboard/settings" label="Settings" />
      <PageTitle title="Business details" />
      <Card>
        <BusinessForm
          name={business.name}
          phone={business.phone ?? ""}
          address={business.address ?? ""}
          minNoticeMinutes={business.minNoticeMinutes}
          maxAdvanceDays={business.maxAdvanceDays}
          slotStepMinutes={business.slotStepMinutes}
        />
      </Card>
    </>
  );
}
