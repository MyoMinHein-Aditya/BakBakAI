import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { createWebhooksService } from "@/modules/webhooks";

const webhooksService = createWebhooksService();

/** Bolna posts the execution object here on every status change of a call. */
export const POST = withApiHandler(async (request) => {
  const body = await parseJsonBody(request);
  const token = new URL(request.url).searchParams.get("token");
  const result = await webhooksService.processBolnaWebhook(request.headers, token, body);
  return ok(result, 200);
});
