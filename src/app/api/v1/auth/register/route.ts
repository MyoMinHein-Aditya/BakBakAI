import { ok, withApiHandler } from "@/lib/api-response";
import { readJsonBody, setSessionCookie } from "@/modules/accounts/accounts.http";
import { registerSchema } from "@/modules/accounts/accounts.schema";
import { registerAccount } from "@/modules/accounts/accounts.service";

export const POST = withApiHandler(async (request) => {
  const input = await readJsonBody(request, registerSchema);
  const { user, session } = await registerAccount(input);

  const response = ok({ userId: user.id, name: user.name }, 201);
  setSessionCookie(response, session, request);
  return response;
});
