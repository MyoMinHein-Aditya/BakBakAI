import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import { acknowledgeTrialMilestone } from "@/modules/wallet/trial";

const milestoneSchema = z.object({
  milestone: z.enum(["WELCOME", "TWO_LEFT", "ONE_LEFT", "EXHAUSTED"]),
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, milestoneSchema);
  const trial = await acknowledgeTrialMilestone(actor.userId, body.milestone);
  return ok({ trial });
});
