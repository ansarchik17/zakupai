import { api } from "@/lib/server";
import { administrator, authRepository } from "@/lib/auth";
import { accessLinkUrl, mailSetup, sendAccessLink, setupProblem } from "@/lib/mail";
import { AppError } from "@/lib/domain";

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  return api(async () => {
    const admin = await administrator(),
      setup = mailSetup();
    if (setup !== "ready") throw new AppError(setupProblem(setup), 503);
    return authRepository().sendPasswordReset(
      admin.id,
      (await params).id,
      async ({ email, name, token }) =>
        sendAccessLink(email, name, accessLinkUrl(request, token), true),
    );
  })(request);
}
