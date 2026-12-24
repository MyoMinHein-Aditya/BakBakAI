import { timingSafeEqual } from "node:crypto";
import { ServiceUnavailableError, UnauthorizedError } from "@/shared/errors/errors";
import {
  resolveProviderVoiceId,
  validateProviderModel,
  type ResolvedBolnaConfig,
} from "@/modules/voice-providers/provider-config";
import {
  buildEventSystemPrompt,
  buildEventWelcomeMessage,
  getBackendBolnaDefaults,
  resolveVerifiedBolnaVoice,
  sanitizeBolnaAgentName,
} from "@/modules/voice-providers/bolna-catalog";
import {
  interpolateScriptTemplate,
  type NormalizedAgentInput,
  type NormalizedAgentResult,
  type NormalizedCallInput,
  type NormalizedCallResult,
  type NormalizedCallStatus,
  type NormalizedWebhookEvent,
  type VoicePack,
  type VoiceProvider,
} from "@/modules/voice-providers/voice-providers.types";
import type { CallStatus } from "@/shared/types/common";

/**
 * Maps official Bolna execution statuses to BakBak.ai internal CallStatus.
 */
export function mapBolnaStatusToCallStatus(rawStatus: string): CallStatus {
  const normalized = rawStatus.trim().toLowerCase();
  switch (normalized) {
    case "scheduled":
    case "queued":
      return "QUEUED";
    case "initiated":
      return "INITIATED";
    case "ringing":
      return "RINGING";
    case "in-progress":
    case "in_progress":
    case "answered":
      return "ANSWERED";
    case "completed":
    case "call-disconnected":
      return "COMPLETED";
    case "busy":
      return "BUSY";
    case "no-answer":
    case "no_answer":
      return "NO_ANSWER";
    case "canceled":
    case "cancelled":
    case "stopped":
      return "CANCELLED";
    case "failed":
    case "error":
    default:
      return "FAILED";
  }
}

function constantTimeMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(actual, "utf8");
  if (a.length !== b.length) {
    return false;
  }
  return timingSafeEqual(a, b);
}

function verifyBolnaWebhookAuth(
  config: ResolvedBolnaConfig,
  headers: Record<string, string | undefined>,
  nodeEnv: string | undefined = process.env.NODE_ENV
): void {
  const secret = config.webhookSecret?.trim();
  if (!secret) {
    if (nodeEnv === "production") {
      throw new UnauthorizedError("Bolna webhook secret is not configured");
    }
    return;
  }

  const lowerHeaders: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(headers)) {
    lowerHeaders[k.toLowerCase()] = v;
  }

  const authHeader = lowerHeaders["authorization"];
  const bearerToken =
    authHeader && authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : undefined;

  const provided =
    lowerHeaders["x-bolna-webhook-secret"] ??
    lowerHeaders["x-webhook-secret"] ??
    bearerToken;

  if (!provided || !constantTimeMatch(secret, provided)) {
    throw new UnauthorizedError("Invalid Bolna webhook secret");
  }
}

export interface BolnaAdapterOptions {
  fetchImpl?: typeof fetch;
  nodeEnv?: string;
}

/**
 * Bolna AI VoiceProvider adapter.
 * Verified against official Bolna API docs: POST /call and execution webhook payloads.
 */
export function createBolnaVoiceProvider(
  config: ResolvedBolnaConfig,
  options: BolnaAdapterOptions = {}
): VoiceProvider {
  const fetchFn = options.fetchImpl ?? fetch;
  const supportedVoicePacks = (Object.keys(config.voiceMappings) as VoicePack[]).filter(
    (pack) => Boolean(config.voiceMappings[pack])
  );

  // LLM overrides are controlled via Bolna agent configuration unless explicitly mapped.
  const supportedModels: string[] = [];

  return {
    name: "bolna",
    capabilities: {
      outboundCalling: true,
      webhooks: true,
      voiceCloning: Boolean(config.voiceMappings.custom),
      callStatusPolling: true,
      supportedVoicePacks,
      supportedModels,
    },

    async createAgent(input: NormalizedAgentInput): Promise<NormalizedAgentResult> {
      const defaults = getBackendBolnaDefaults();
      const agentName = sanitizeBolnaAgentName(input.agentName);
      const shortLang = input.languageCode.toLowerCase().startsWith("mr")
        ? "mr"
        : input.languageCode.toLowerCase().startsWith("en")
          ? "en"
          : "hi";

      const voiceEntry = resolveVerifiedBolnaVoice(input.voicePack, input.languageCode);
      const welcomeMessage =
        input.welcomeMessage ??
        buildEventWelcomeMessage({
          eventTitle: agentName,
          languageCode: input.languageCode,
          agentGender: voiceEntry.gender,
          voicePack: input.voicePack,
        });
      const systemPrompt =
        input.prompt && input.prompt.includes("GLOBAL BASE SYSTEM PROMPT")
          ? input.prompt
          : buildEventSystemPrompt({
              eventTitle: agentName,
              customerPrompt: input.prompt,
              voiceLabel: voiceEntry.label,
              voiceCategory: voiceEntry.category,
              agentGender: voiceEntry.gender,
            });

      const payload = {
        agent_config: {
          agent_name: agentName,
          agent_type: "other",
          agent_welcome_message: welcomeMessage,
          ...(input.webhookUrl ? { webhook_url: input.webhookUrl } : {}),
          tasks: [
            {
              task_type: "conversation",
              tools_config: {
                input: {
                  provider: defaults.telephonyProvider,
                  format: "wav",
                },
                output: {
                  provider: defaults.telephonyProvider,
                  format: "wav",
                },
                transcriber: {
                  provider: defaults.sttProvider,
                  model: defaults.sttModel,
                  language: shortLang,
                  stream: true,
                },
                llm_agent: {
                  agent_type: "simple_llm_agent",
                  agent_flow_type: "streaming",
                  llm_config: {
                    provider: defaults.llmProvider,
                    model: defaults.llmModel,
                    max_tokens: 150,
                    temperature: 0.2,
                  },
                },
                synthesizer: {
                  provider: defaults.ttsProvider,
                  stream: true,
                  caching: true,
                  audio_format: "wav",
                  provider_config: {
                    model: voiceEntry.providerModel ?? defaults.ttsModel,
                    voice: voiceEntry.providerVoiceName,
                    voice_id: voiceEntry.providerVoiceId,
                    language: shortLang,
                    speed: 1.0,
                    loudness: 1.0,
                  },
                },
              },
              toolchain: {
                execution: "parallel",
                pipelines: [["transcriber", "llm", "synthesizer"]],
              },
              task_config: {
                hangup_after_silence: 10,
                hangup_after_LLMCall: true,
                call_terminate: 60,
                check_if_user_online: true,
              },
            },
          ],
        },
        agent_prompts: {
          task_1: {
            system_prompt: systemPrompt,
          },
        },
      };

      const res = await fetchFn(`${config.baseUrl}/v2/agent`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const agentId =
        (data && typeof data.agent_id === "string" && data.agent_id) ||
        (data && typeof data.id === "string" && data.id) ||
        null;

      if (!res.ok || !agentId) {
        const message =
          (data && typeof data.message === "string" && data.message) ||
          `Bolna agent creation failed (HTTP ${res.status})`;
        throw new ServiceUnavailableError(message);
      }

      return {
        provider: "bolna",
        providerAgentId: agentId,
        agentName: input.agentName,
      };
    },

    async updateAgent(
      providerAgentId: string,
      input: NormalizedAgentInput
    ): Promise<NormalizedAgentResult> {
      const defaults = getBackendBolnaDefaults();
      const agentName = sanitizeBolnaAgentName(input.agentName);
      const shortLang = input.languageCode.toLowerCase().startsWith("mr")
        ? "mr"
        : input.languageCode.toLowerCase().startsWith("en")
          ? "en"
          : "hi";

      const voiceEntry = resolveVerifiedBolnaVoice(input.voicePack, input.languageCode);
      const welcomeMessage =
        input.welcomeMessage ??
        buildEventWelcomeMessage({
          eventTitle: agentName,
          languageCode: input.languageCode,
          agentGender: voiceEntry.gender,
          voicePack: input.voicePack,
        });
      const systemPrompt =
        input.prompt && input.prompt.includes("GLOBAL BASE SYSTEM PROMPT")
          ? input.prompt
          : buildEventSystemPrompt({
              eventTitle: agentName,
              customerPrompt: input.prompt,
              voiceLabel: voiceEntry.label,
              voiceCategory: voiceEntry.category,
              agentGender: voiceEntry.gender,
            });

      const payload = {
        agent_config: {
          agent_name: agentName,
          agent_welcome_message: welcomeMessage,
          ...(input.webhookUrl ? { webhook_url: input.webhookUrl } : {}),
          tasks: [
            {
              task_type: "conversation",
              tools_config: {
                input: {
                  provider: defaults.telephonyProvider,
                  format: "wav",
                },
                output: {
                  provider: defaults.telephonyProvider,
                  format: "wav",
                },
                transcriber: {
                  provider: defaults.sttProvider,
                  model: defaults.sttModel,
                  language: shortLang,
                  stream: true,
                },
                llm_agent: {
                  agent_type: "simple_llm_agent",
                  agent_flow_type: "streaming",
                  llm_config: {
                    provider: defaults.llmProvider,
                    model: defaults.llmModel,
                    max_tokens: 150,
                    temperature: 0.2,
                  },
                },
                synthesizer: {
                  provider: defaults.ttsProvider,
                  stream: true,
                  caching: true,
                  audio_format: "wav",
                  provider_config: {
                    model: voiceEntry.providerModel ?? defaults.ttsModel,
                    voice: voiceEntry.providerVoiceName,
                    voice_id: voiceEntry.providerVoiceId,
                    language: shortLang,
                    speed: 1.0,
                    loudness: 1.0,
                  },
                },
              },
              toolchain: {
                execution: "parallel",
                pipelines: [["transcriber", "llm", "synthesizer"]],
              },
              task_config: {
                hangup_after_silence: 10,
                hangup_after_LLMCall: true,
                call_terminate: 60,
                check_if_user_online: true,
              },
            },
          ],
        },
        agent_prompts: {
          task_1: {
            system_prompt: systemPrompt,
          },
        },
      };

      const res = await fetchFn(
        `${config.baseUrl}/v2/agent/${encodeURIComponent(providerAgentId)}`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        }
      );

      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok) {
        const message =
          (data && typeof data.message === "string" && data.message) ||
          `Bolna agent update failed (HTTP ${res.status})`;
        throw new ServiceUnavailableError(message);
      }

      return {
        provider: "bolna",
        providerAgentId,
        agentName: input.agentName,
      };
    },

    async createCall(input: NormalizedCallInput): Promise<NormalizedCallResult> {
      if (!config.telephonyEnabled) {
        throw new ServiceUnavailableError(
          "Voice provider 'bolna' telephony is disabled (set BOLNA_TELEPHONY_ENABLED=true to enable outbound calls)."
        );
      }

      const effectiveAgentId = input.providerAgentId?.trim() || config.agentId?.trim();
      if (!effectiveAgentId) {
        throw new ServiceUnavailableError(
          "No provider agent is provisioned for this event. Provision the event agent before launching calls."
        );
      }

      validateProviderModel("bolna", supportedModels, input.llmModel);

      let resolvedVoiceId: string | undefined;
      try {
        resolvedVoiceId =
          resolveVerifiedBolnaVoice(input.voicePack, input.languageCode).providerVoiceId ??
          undefined;
      } catch {
        resolvedVoiceId =
          input.voicePack === "custom" || config.voiceMappings[input.voicePack]
            ? resolveProviderVoiceId(
                "bolna",
                config.voiceMappings,
                input.voicePack,
                input.customVoiceId
              )
            : undefined;
      }

      const renderedPrompt = interpolateScriptTemplate(input.promptTemplate, {
        ...input.variables,
        guestName: input.variables.guestName ?? input.guestName,
      });

      const body: Record<string, unknown> = {
        agent_id: effectiveAgentId,
        recipient_phone_number: input.recipientPhoneE164,
        ...(config.fromNumber ? { from_phone_number: config.fromNumber } : {}),
        ...(input.scheduledAtIso ? { scheduled_at: input.scheduledAtIso } : {}),
        user_data: {
          customer_name: input.guestName ?? input.variables.guestName ?? "",
          guest_name: input.guestName ?? input.variables.guestName ?? "",
          host_name: input.variables.hostName ?? "",
          event_name: input.variables.eventName ?? "",
          event_type: input.variables.eventType ?? "",
          event_date: input.variables.eventDate ?? "",
          event_time: input.variables.eventTime ?? "",
          venue_name: input.variables.venueName ?? "",
          venue_address: input.variables.venueAddress ?? "",
          venue: input.variables.venue ?? "",
          event_description: input.variables.eventDescription ?? "",
          agent_gender: input.variables.agentGender ?? "female",
          language_code: input.languageCode,
          rendered_prompt: renderedPrompt,
          bakbak_call_job_id: input.callJobId,
          bakbak_event_id: input.eventId,
          bakbak_guest_id: input.guestId,
          bakbak_idempotency_key: input.idempotencyKey,
        },
        ...(resolvedVoiceId ? { agent_data: { voice_id: resolvedVoiceId } } : {}),
      };

      const res = await fetchFn(`${config.baseUrl}/call`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !data || typeof data.execution_id !== "string") {
        const message =
          (data && typeof data.message === "string" && data.message) ||
          `Bolna call initiation failed (HTTP ${res.status})`;
        throw new ServiceUnavailableError(message);
      }

      const rawStatus = typeof data.status === "string" ? data.status : "queued";
      return {
        provider: "bolna",
        providerCallId: data.execution_id,
        status: mapBolnaStatusToCallStatus(rawStatus),
        rawStatus,
        queued: rawStatus.toLowerCase() === "queued" || rawStatus.toLowerCase() === "scheduled",
      };
    },

    async getCallStatus(providerCallId: string): Promise<NormalizedCallStatus> {
      const res = await fetchFn(
        `${config.baseUrl}/executions/${encodeURIComponent(providerCallId)}`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
          },
        }
      );

      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (!res.ok || !data) {
        throw new ServiceUnavailableError(`Bolna status check failed (HTTP ${res.status})`);
      }

      const rawStatus = typeof data.status === "string" ? data.status : "failed";
      const telephonyData =
        data.telephony_data && typeof data.telephony_data === "object"
          ? (data.telephony_data as Record<string, unknown>)
          : undefined;

      return {
        provider: "bolna",
        providerCallId,
        status: mapBolnaStatusToCallStatus(rawStatus),
        rawStatus,
        durationSeconds:
          typeof data.conversation_duration === "number"
            ? data.conversation_duration
            : typeof telephonyData?.duration === "number"
              ? telephonyData.duration
              : undefined,
        transcript: typeof data.transcript === "string" ? data.transcript : undefined,
        recordingUrl:
          typeof telephonyData?.recording_url === "string"
            ? telephonyData.recording_url
            : undefined,
      };
    },

    async endCall(providerCallId: string): Promise<void> {
      const res = await fetchFn(
        `${config.baseUrl}/call/${encodeURIComponent(providerCallId)}/stop`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
          },
        }
      );

      // 404/409 indicates the execution already finished on Bolna's side.
      if (!res.ok && res.status !== 404 && res.status !== 409) {
        const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        const message =
          (data && typeof data.message === "string" && data.message) ||
          `Bolna call stop failed (HTTP ${res.status})`;
        throw new ServiceUnavailableError(message);
      }
    },

    async normalizeWebhook(
      payload: unknown,
      headers: Record<string, string | undefined>
    ): Promise<NormalizedWebhookEvent> {
      verifyBolnaWebhookAuth(config, headers, options.nodeEnv);

      if (!payload || typeof payload !== "object") {
        throw new Error("Invalid Bolna webhook payload");
      }

      const record = payload as Record<string, unknown>;
      const executionId =
        typeof record.execution_id === "string" ? record.execution_id.trim() : "";
      if (!executionId) {
        throw new Error("Bolna webhook payload missing execution_id");
      }

      const rawStatus = typeof record.status === "string" ? record.status : "failed";
      const telephonyData =
        record.telephony_data && typeof record.telephony_data === "object"
          ? (record.telephony_data as Record<string, unknown>)
          : undefined;

      return {
        provider: "bolna",
        providerEventId: `${executionId}:${rawStatus.toLowerCase()}`,
        providerCallId: executionId,
        status: mapBolnaStatusToCallStatus(rawStatus),
        rawStatus,
        durationSeconds:
          typeof record.conversation_duration === "number" && Number.isFinite(record.conversation_duration)
            ? Math.round(record.conversation_duration)
            : typeof telephonyData?.duration === "number" && Number.isFinite(telephonyData.duration)
              ? Math.round(telephonyData.duration)
              : undefined,
        transcript: typeof record.transcript === "string" ? record.transcript : undefined,
        recordingUrl:
          typeof telephonyData?.recording_url === "string"
            ? telephonyData.recording_url
            : undefined,
        extractedData:
          record.extracted_data && typeof record.extracted_data === "object"
            ? (record.extracted_data as Record<string, unknown>)
            : undefined,
        errorMessage:
          typeof record.termination_reason === "string"
            ? record.termination_reason
            : undefined,
        rawPayload: payload,
      };
    },
  };
}
