import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { BOLNA_VERIFIED_VOICE_CATALOG } from "@/modules/voice-providers/bolna-catalog";

/**
 * Returns the customer-facing Sarvam voice packs configured through Bolna
 * WITHOUT exposing provider names, model IDs, or API credentials.
 */
export const GET = withApiHandler(async (request) => {
  await requireAuth(request);

  const voices = BOLNA_VERIFIED_VOICE_CATALOG.map((v) => ({
    id: v.id,
    label: v.label,
    category: v.category,
    description: v.description,
    supportedLanguages: v.supportedLanguages,
    available: v.available,
    ...(v.unavailableReason ? { unavailableReason: v.unavailableReason } : {}),
  }));

  return ok(voices, 200);
});
