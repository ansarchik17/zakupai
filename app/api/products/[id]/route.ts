import { api, body, owner, repository } from "@/lib/server";
import { z } from "zod";
const visibility = z.object({ active: z.boolean() }).strict();
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return api(async (r) => {
    const input = await body(r),
      { id } = await params;
    if (input && typeof input === "object" && "active" in input)
      await repository().toggleProduct(
        await owner(),
        id,
        visibility.parse(input).active,
      );
    else await repository().updateProduct(await owner(), id, input);
    return { ok: true };
  })(request);
}
