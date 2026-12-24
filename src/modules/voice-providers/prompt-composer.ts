import {
  assembleCallPrompt,
  assembleCallPromptSync,
  resolveEventDateString,
  resolveEventTimeString,
  type AssembledCallPrompt,
  type PromptAssemblyEventInput,
  type PromptAssemblyGuestInput,
} from "@/modules/voice-providers/promptAssemblyService";
import type { AgentGender } from "@/modules/event-templates";

export type DynamicEventPromptInput = PromptAssemblyEventInput;
export type GuestContextInput = PromptAssemblyGuestInput;
export { resolveEventDateString, resolveEventTimeString };

export interface ComposedCallPrompt {
  /** Layer 1: Mandatory Global Base System Prompt + Gender Directive. */
  baseSystemPrompt: string;
  /** Layer 2 + 3 + 4: Event-specific prompt, user-added prompt, and event context. */
  eventPrompt: string;
  /** Guest-specific runtime context (never includes phone number for spoken output). */
  guestContext: string;
  /** Combined final prompt: Layer 1 -> Layer 2 -> Layer 3 -> Layer 4. */
  finalPrompt: string;
  /** Resolved safe values for Bolna `user_data` variable injection. */
  resolvedVariables: AssembledCallPrompt["resolvedVariables"];
  /** Prompt version & gender metadata for auditing. */
  metadata: AssembledCallPrompt["metadata"];
}

function toComposedCallPrompt(assembled: AssembledCallPrompt): ComposedCallPrompt {
  const eventPromptParts = [
    assembled.eventBasePrompt,
    assembled.userAdditionalPrompt,
    assembled.runtimeContext,
  ].filter(Boolean);

  return {
    baseSystemPrompt: assembled.globalBasePrompt,
    eventPrompt: eventPromptParts.join("\n\n"),
    guestContext: assembled.runtimeContext,
    finalPrompt: assembled.finalPrompt,
    resolvedVariables: assembled.resolvedVariables,
    metadata: assembled.metadata,
  };
}

/**
 * Synchronous 4-Layer Prompt Composer.
 */
export function composeInvitationPrompt(params: {
  event: DynamicEventPromptInput;
  guest: GuestContextInput;
  agentGender?: AgentGender | null;
  voicePack?: string | null;
  voiceLabel?: string | null;
  voiceCategory?: string | null;
  globalBasePrompt?: string | null;
  eventBasePrompt?: string | null;
  now?: Date;
}): ComposedCallPrompt {
  const assembled = assembleCallPromptSync({
    event: params.event,
    guest: params.guest,
    agentConfig: {
      agentGender: params.agentGender,
      voicePack: params.voicePack,
      voiceLabel: params.voiceLabel,
      voiceCategory: params.voiceCategory,
    },
    globalBasePromptContent: params.globalBasePrompt,
    eventBasePromptContent: params.eventBasePrompt,
    now: params.now,
  });
  return toComposedCallPrompt(assembled);
}

/**
 * Async variant that loads the active DB-backed Global Base Prompt and Event-Specific Base Prompt
 * (with safe default fallbacks) before assembling the 4-layer prompt.
 */
export async function composeInvitationPromptWithStoredBase(params: {
  event: DynamicEventPromptInput;
  guest: GuestContextInput;
  agentGender?: AgentGender | null;
  voicePack?: string | null;
  voiceLabel?: string | null;
  voiceCategory?: string | null;
  now?: Date;
}): Promise<ComposedCallPrompt> {
  const assembled = await assembleCallPrompt({
    event: params.event,
    guest: params.guest,
    agentConfig: {
      agentGender: params.agentGender,
      voicePack: params.voicePack,
      voiceLabel: params.voiceLabel,
      voiceCategory: params.voiceCategory,
    },
    now: params.now,
  });
  return toComposedCallPrompt(assembled);
}
