import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { ValidationError } from "@/shared/errors/errors";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  assignedEventTypeSchema,
  contactNumberSchema,
  eventImageUrlSchema,
  renderInvitationContent,
  validateEventSpecificData,
} from "@/modules/event-templates";
import { composeInvitationPromptWithStoredBase } from "@/modules/voice-providers/prompt-composer";

const previewRequestSchema = z
  .object({
    eventType: z.string().trim().min(1, "Event Type is required"),
    eventName: z.string().trim().min(1, "Event Name is required").max(200),
    hostName: z.string().trim().min(1, "Host Name is required").max(160),
    venueName: z.string().trim().min(1, "Venue Name is required").max(200),
    venueAddress: z.string().trim().min(1, "Complete Venue Address is required").max(500),
    eventDate: z.string().trim().min(1, "Event Date is required"),
    startTime: z.string().trim().min(1, "Start Time is required"),
    endTime: z.string().trim().max(60).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    contactNumber: contactNumberSchema,
    eventImageUrl: eventImageUrlSchema,
    eventSpecificData: z.record(z.unknown()),
    guestName: z.string().trim().max(120).optional(),
  })
  .strict();

export const POST = withApiHandler(async (request) => {
  await requireAuth(request);
  const body = await parseJsonBody(request, previewRequestSchema);

  const typeParsed = assignedEventTypeSchema.safeParse(body.eventType);
  if (!typeParsed.success) {
    throw new ValidationError(`Unsupported eventType '${body.eventType}'`, {
      fieldErrors: {
        eventType: [
          "eventType must be one of: birthday_party, wedding_ceremony, engagement_ceremony, wedding_anniversary, baby_shower",
        ],
      },
    });
  }

  const eventType = typeParsed.data;
  const validatedSpecificData = validateEventSpecificData(
    eventType,
    body.eventSpecificData
  ) as unknown as Record<string, unknown>;

  const rendered = renderInvitationContent({
    eventType,
    eventName: body.eventName,
    hostName: body.hostName,
    venueName: body.venueName,
    venueAddress: body.venueAddress,
    eventDate: body.eventDate,
    eventTime: body.startTime,
    description: body.description,
    eventSpecificData: validatedSpecificData,
    guestName: body.guestName || "Rahul",
  });

  const composedPrompt = await composeInvitationPromptWithStoredBase({
    event: {
      eventType,
      eventTitle: body.eventName,
      hostName: body.hostName,
      eventDate: body.eventDate,
      eventTime: body.startTime,
      venue: body.venueName,
      venueAddress: body.venueAddress,
      description: body.description,
      customerScript: rendered.editableVoiceScript,
      eventSpecificData: validatedSpecificData,
    },
    guest: { guestName: body.guestName || "Rahul" },
  });

  return ok({
    eventType,
    validatedSpecificData,
    invitation: rendered,
    promptPreview: {
      layer1GlobalSystemPrompt: composedPrompt.baseSystemPrompt,
      layer2EventSpecificPrompt: composedPrompt.eventPrompt,
      layer3GuestContext: composedPrompt.guestContext,
      finalPrompt: composedPrompt.finalPrompt,
    },
  });
});
