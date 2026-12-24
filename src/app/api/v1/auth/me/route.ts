import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { createUserService, prismaUserRepository } from "@/modules/users";

const userService = createUserService(prismaUserRepository);

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const profile = await userService.getProfile(actor);

  return ok({
    userId: profile.id,
    role: profile.role,
    email: profile.email,
    name: profile.name,
  });
});
