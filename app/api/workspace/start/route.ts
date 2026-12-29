import { api, body, database, owner } from "@/lib/server";
import { leaveDemo } from "@/lib/demo";
export const POST = api(async (request) => {
  await leaveDemo(database(), await owner(), await body(request));
  return { ok: true };
});
