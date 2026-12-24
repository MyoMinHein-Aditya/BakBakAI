import { ok, withApiHandler } from "@/lib/api-response";
import { ValidationError } from "@/lib/errors";
import { createWebhooksService } from "@/modules/webhooks";

const webhooksService = createWebhooksService();

/** Exotel posts JSON when asked, otherwise a form or multipart body. Read either. */
async function readBody(request: Request): Promise<unknown> {
  const type = request.headers.get("content-type") ?? "";
  try {
    if (type.includes("application/json")) {
      return await request.json();
    }
    const form = await request.formData();
    const body: Record<string, unknown> = {};
    for (const [key, value] of form.entries()) {
      if (typeof value === "string") body[key] = value;
    }
    return body;
  } catch {
    throw new ValidationError("Unreadable Exotel callback body");
  }
}

/** Exotel call updates. The secret is the ?token= in the callback URL BakBak gave Exotel. */
export const POST = withApiHandler(async (request) => {
  const body = await readBody(request);
  const token = new URL(request.url).searchParams.get("token");
  const result = await webhooksService.processExotelStatusWebhook(request.headers, body, token);
  return ok(result, 200);
});
