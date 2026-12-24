import { ok, withApiHandler } from "@/shared/api/api-response";
import { ValidationError } from "@/shared/errors/errors";
import { enforceRateLimit } from "@/infrastructure/cache/rate-limit";
import { validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { createCallsService, startCampaignSchema } from "@/modules/calls";

const callsService = createCallsService();

export const POST = withApiHandler<{ campaignId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { campaignId } = await context.params;

  await enforceRateLimit({
    bucket: "campaign-start",
    identifier: `${actor.userId}:${campaignId}`,
    limit: 5,
    windowSeconds: 60,
  });

  const rawText = await request.text();
  let parsedJson: unknown = {};
  if (rawText.trim().length > 0) {
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new ValidationError("Invalid JSON request body");
    }
  }

  const input = validateInput(startCampaignSchema, parsedJson);
  const result = await callsService.startDemoCampaign(actor, campaignId, input);
  return ok(result, 200);
});
