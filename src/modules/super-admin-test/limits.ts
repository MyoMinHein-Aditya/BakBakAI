import { ValidationError } from "@/lib/errors";
import { validateTtsCompatibility } from "@/modules/voice/tts-compatibility";

export const TEST_ENV_DEFAULT_RECIPIENTS = 2;
export const TEST_ENV_MAX_RECIPIENTS = 5;
export const TEST_ENV_MAX_CONCURRENCY = 1;

export async function validateTestEnvironmentLimits(input: {
  recipientCount: number;
  requestedLimit?: number;
  voiceId?: string;
}) {
  if (input.requestedLimit !== undefined && input.requestedLimit > TEST_ENV_MAX_RECIPIENTS) {
    throw new ValidationError(
      `Test environment recipient limit cannot exceed ${TEST_ENV_MAX_RECIPIENTS} (requested ${input.requestedLimit}).`
    );
  }
  if (input.recipientCount > TEST_ENV_MAX_RECIPIENTS) {
    throw new ValidationError(
      `Test campaign rejected: maximum ${TEST_ENV_MAX_RECIPIENTS} recipients allowed in Test Environment (received ${input.recipientCount}).`
    );
  }
  if (input.voiceId) {
    const compat = validateTtsCompatibility({
      provider: "sarvam",
      modelId: "bulbul:v4-flash",
      voiceId: input.voiceId,
      languageCode: "hi-IN",
    });
    if (!compat.compatible) {
      throw new ValidationError(compat.reason);
    }
  }
}
