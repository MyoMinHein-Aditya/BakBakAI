import { ok, withApiHandler } from "@/lib/api-response";
import { ForbiddenError, ValidationError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { validateInput } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import { createCallsService, startCampaignSchema } from "@/modules/calls";

const callsService = createCallsService();

export const POST = withApiHandler<{ campaignId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { campaignId } = await context.params;

  const campaign = await prisma.campaign
    .findUnique({
      where: { id: campaignId },
      select: {
        event: {
          select: {
            organization: {
              select: { serviceEnabled: true, status: true },
            },
          },
        },
      },
    })
    .catch(() => null);
  const org = campaign?.event?.organization;
  if (org && (!org.serviceEnabled || org.status === "SUSPENDED")) {
    throw new ForbiddenError("Organization service is currently paused or suspended by Super Admin.");
  }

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
