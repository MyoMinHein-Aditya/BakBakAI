import { ok, withApiHandler } from "@/lib/api-response";
import { readJsonBody, setSessionCookie } from "@/modules/accounts/accounts.http";
import { loginSchema } from "@/modules/accounts/accounts.schema";
import { loginAccount } from "@/modules/accounts/accounts.service";

export const POST = withApiHandler(async (request) => {
  const input = await readJsonBody(request, loginSchema);
  const { user, session } = await loginAccount(input);

  const response = ok({ userId: user.id, name: user.name }, 200);
  setSessionCookie(response, session, request);
  return response;
});
