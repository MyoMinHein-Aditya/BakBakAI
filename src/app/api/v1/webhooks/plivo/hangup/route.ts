import { ok, withApiHandler } from "@/lib/api-response";
import { UnauthorizedError, ValidationError } from "@/lib/errors";
import { getServerEnv } from "@/config/env";
import { plivoHangupUrl } from "@/modules/telephony/factory";
import { verifyPlivoSignatureV3 } from "@/modules/telephony/plivo.adapter";
import { createWebhooksService } from "@/modules/webhooks";

const webhooksService = createWebhooksService();

/** Plivo posts hangups form-encoded. Keep the fields as strings. */
async function readForm(request: Request): Promise<Record<string, string>> {
  try {
    const form = await request.formData();
    const body: Record<string, string> = {};
    for (const [key, value] of form.entries()) {
      if (typeof value === "string") body[key] = value;
    }
    return body;
  } catch {
    throw new ValidationError("Unreadable Plivo hangup body");
  }
}

/**
 * Plivo hangup callback. It is accepted only with a valid X-Plivo-Signature-V3 for the exact
 * URL BakBak gave Plivo. Without an Auth Token, production refuses it outright.
 */
export const POST = withApiHandler(async (request) => {
  const env = getServerEnv();
  const params = await readForm(request);
  const signedUrl = plivoHangupUrl(env.NEXT_PUBLIC_APP_URL);

  if (!env.PLIVO_AUTH_TOKEN) {
    if (env.NODE_ENV === "production") {
      throw new UnauthorizedError("Plivo webhook signing is not configured");
    }
  } else {
    const valid =
      signedUrl !== undefined &&
      verifyPlivoSignatureV3({
        signedUrl,
        nonce: request.headers.get("x-plivo-signature-v3-nonce"),
        signatureHeader: request.headers.get("x-plivo-signature-v3"),
        params,
        authToken: env.PLIVO_AUTH_TOKEN,
      });
    if (!valid) {
      throw new UnauthorizedError("Invalid Plivo webhook signature");
    }
  }

  const result = await webhooksService.processPlivoHangupWebhook(params);
  return ok(result, 200);
});
