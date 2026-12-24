import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { createWebhooksService } from "@/modules/webhooks";

const webhooksService = createWebhooksService();

export const POST = withApiHandler(async (request) => {
  const body = await parseJsonBody(request);
  const result = await webhooksService.processExotelStatusWebhook(request.headers, body);
  return ok(result, 200);
});
