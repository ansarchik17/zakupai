import { notFound } from "next/navigation";
import { repository } from "@/lib/server";
import { AppError } from "@/lib/domain";
import { OrderStatus } from "@/components/order-status";
export const dynamic = "force-dynamic";
async function load(token: string) {
  try {
    return await repository().publicOrder(token);
  } catch (e) {
    if (e instanceof AppError && e.status === 404) notFound();
    throw e;
  }
}
export default async function OrderPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  return <OrderStatus initial={await load(token)} token={token} />;
}
