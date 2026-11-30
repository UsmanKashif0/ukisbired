/** ADD MEMBER: name + phone, then straight on to their first payment. */
import { BackLink } from "@/components/back-link";
import { Card, PageTitle } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/current";
import { AddMemberForm } from "./add-member-form";

export default async function NewMemberPage() {
  await requireAdmin();
  return (
    <>
      <BackLink href="/dashboard/customers" label="Customers" />
      <PageTitle title="Add member" subtitle="If the phone number is already saved, that member is opened instead." />
      <Card>
        <AddMemberForm />
      </Card>
    </>
  );
}
