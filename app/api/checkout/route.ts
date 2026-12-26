import { api, body, repository } from "@/lib/server";
import { clientIp } from "@/lib/auth";
export const POST = api(async (request) =>
  repository().createOrder(await body(request), undefined, {
    ip: clientIp(request),
  }),
);
