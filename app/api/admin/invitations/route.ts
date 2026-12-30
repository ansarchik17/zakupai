import { api, body } from "@/lib/server";
import { administrator, authRepository } from "@/lib/auth";
import { invitationInput } from "@/lib/auth-repository";
import { accessLinkUrl, mailSetup, sendAccessLink, setupProblem } from "@/lib/mail";
import { AppError } from "@/lib/domain";

export const POST = api(async (request) => {
  const admin = await administrator(),
    input = invitationInput.parse(await body(request)),
    setup = mailSetup();
  if (setup !== "ready") throw new AppError(setupProblem(setup), 503);
  const link = await authRepository().invite(admin.id, input),
    url = accessLinkUrl(request, link.token);
  let delivery: "sent" | "failed" = "sent",
    problem: string | undefined;
  try {
    await sendAccessLink(link.email, link.name, url);
  } catch (e) {
    delivery = "failed";
    problem = e instanceof AppError ? e.message : undefined;
  }
  await authRepository().delivery(link.id, delivery);
  return { url, expiresAt: link.expiresAt, delivery, problem };
});
