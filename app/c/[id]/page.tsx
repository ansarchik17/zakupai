import { notFound } from "next/navigation";
import { repository } from "@/lib/server";
import { AppError } from "@/lib/domain";
import { Shop } from "@/components/shop";
export const dynamic = "force-dynamic";
async function load(id: string) {
  try {
    return await repository().shop(id);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  }
}
export default async function CampaignPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ product?: string | string[] }>;
}) {
  const shop = await load((await params).id),
    { product } = await searchParams;
  return (
    <Shop
      {...shop}
      productId={typeof product === "string" ? product : undefined}
    />
  );
}
