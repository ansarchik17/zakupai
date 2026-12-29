import { cookies } from "next/headers";
import { api, body, owner } from "@/lib/server";
import { authRepository, SESSION_COOKIE } from "@/lib/auth";

export const POST = api(async (request) => {
  await authRepository().changePassword(
    await owner(),
    (await cookies()).get(SESSION_COOKIE)?.value,
    await body(request),
  );
  return { ok: true };
});
