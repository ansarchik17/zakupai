import { requireUser } from "@/lib/auth";
import { repository } from "@/lib/server";
import { Dashboard } from "@/components/dashboard";
export const dynamic = "force-dynamic";
export default async function Home({
  searchParams,
}: {
  searchParams: Promise<{ view?: string | string[] }>;
}) {
  const user = await requireUser(),
    { view } = await searchParams;
  return (
    <Dashboard
      initial={await repository().dashboard(user.id)}
      userName={user.name}
      userRole={user.role}
      initialView={typeof view === "string" ? view : undefined}
    />
  );
}
