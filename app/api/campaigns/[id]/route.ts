import { api, body, owner, repository } from "@/lib/server";
import { z } from "zod";
const statusChange = z
  .object({ status: z.enum(["open", "closed", "completed"]) })
  .strict();
export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return api(async (r) => {
    const input = await body(r),
      { id } = await params;
    if (input && typeof input === "object" && "status" in input)
      await repository().setCampaign(
        await owner(),
        id,
        statusChange.parse(input).status,
      );
    else await repository().updateCampaign(await owner(), id, input);
    return { ok: true };
  })(request);
}
