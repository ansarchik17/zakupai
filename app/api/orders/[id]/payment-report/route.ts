import { api, owner, repository } from "@/lib/server";
export async function DELETE(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return api(async () => {
    await repository().dismissPaymentReport(await owner(), (await params).id);
    return { ok: true };
  })(request);
}
