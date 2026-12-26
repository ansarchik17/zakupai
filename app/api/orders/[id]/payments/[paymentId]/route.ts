import { api, owner, repository } from "@/lib/server";
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string; paymentId: string }> },
) {
  return api(async () => {
    const { id, paymentId } = await params;
    return repository().reversePayment(await owner(), id, paymentId);
  })(request);
}
