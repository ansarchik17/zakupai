import { api } from "@/lib/server";
import { administrator, authRepository } from "@/lib/auth";
import { mailSetup } from "@/lib/mail";

export const GET = api(async () => ({
  ...(await authRepository().overview((await administrator()).id)),
  mailSetup: mailSetup(),
}));
