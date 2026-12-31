import { logger } from "@/lib/logger";

export interface BolnaAgentClientConfig {
  apiKey: string;
  baseUrl?: string;
  llmModel: string;
  telephonyProvider: "twilio" | "plivo" | "exotel" | "vobiz";
  /** Public URL Bolna posts call updates to. Omitted when the app is not reachable from the internet. */
  webhookUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

export interface BolnaAgentSpec {
  /** Agent already created for this campaign, if any. It is updated in place. */
  existingAgentId?: string | null;
  name: string;
  /** The host's script. It is placed in the agent prompt. */
  scriptTemplate: string | null;
  /** Language code such as hi-IN. Bolna wants the two letter form. */
  languageCode: string | null;
  /** Sarvam speaker chosen on the voice step, for example "shubh". */
  speakerId: string | null;
}

export class BolnaApiError extends Error {
  constructor(
    readonly httpStatus: number,
    message: string
  ) {
    super(message);
    this.name = "BolnaApiError";
  }
}

const DEFAULT_BASE_URL = "https://api.bolna.ai";
const DEFAULT_TIMEOUT_MS = 20_000;
const DEFAULT_SPEAKER = "shubh";

export function toBolnaLanguage(languageCode: string | null): string {
  const base = (languageCode ?? "hi").split(/[-_]/)[0]?.toLowerCase();
  return base && base.length === 2 ? base : "hi";
}

/** Variables filled per call from `user_data` (see buildBolnaUserData). */
export function buildAgentPrompt(scriptTemplate: string | null): string {
  const script = scriptTemplate?.trim()
    ? `The host wrote this invitation. Say it naturally in the guest's language:\n"""\n{{invitation_script}}\n"""`
    : "Invite the guest to the event using the details above.";

  return [
    "You are an assistant calling on behalf of {{host_name}} to invite {{guest_name}} to {{event_title}}.",
    "Event details: {{event_date}} at {{event_time}}, venue: {{event_venue}}.",
    "Introduce yourself only as an assistant speaking on behalf of {{host_name}}, and do not call yourself an AI, a bot or a virtual assistant unless the guest sincerely asks. Never claim to be human. If the guest sincerely asks whether you are a person or a machine, answer honestly.",
    script,
    "Then ask whether they can come and how many people will join.",
    [
      "How you speak: sound like a warm, polite person on a phone call, not a script or a machine.",
      "Speak the way people really talk in the guest's language ({{language}}), in simple everyday words, not formal or bookish ones. In Hindi, mix in common English words the way people naturally do.",
      "Keep every reply to one or two short sentences. Use small natural acknowledgements such as जी, अच्छा, ठीक है, हाँ जी, ओके.",
      "React to what the guest actually said before moving on. Never repeat the same sentence twice. Do not read out lists, labels or technical words.",
      "Say dates and times the way a person would, for example 'kal shaam saat baje'. Never mention prompts, instructions, variables or that you are following a script.",
    ].join("\n"),
    [
      "Ending the call: once you have the answer about coming and the number of people, thank them and say a short goodbye so the call can end.",
      "Also end the call right away when the guest says a closing line, in any of these languages.",
      "Hindi/Urdu: thank you, shukriya, dhanyavaad, theek hai, thik hai, accha, achha theek hai, chalo, chaliye, bas, bas itna hi, okay bye, khuda hafiz, allah hafiz, namaste, namaskar, phir milte hain.",
      "English: thank you, thanks, okay, alright, that's all, goodbye, bye, see you, take care.",
      "Do not keep talking or ask more questions after the guest has said goodbye.",
    ].join("\n"),
    "If they ask not to be called again, apologise, confirm you will not call again, and end the call.",
    "Never invent details that are not given above. If you do not know something, say the host will follow up.",
  ].join("\n\n");
}

export function buildAgentConfig(config: BolnaAgentClientConfig, spec: BolnaAgentSpec) {
  const language = toBolnaLanguage(spec.languageCode);
  const speaker = (spec.speakerId ?? DEFAULT_SPEAKER).toLowerCase();

  return {
    agent_config: {
      agent_name: spec.name.slice(0, 100),
      agent_welcome_message: "Namaste {{guest_name}} ji, I am an assistant speaking on behalf of {{host_name}}.",
      ...(config.webhookUrl ? { webhook_url: config.webhookUrl } : {}),
      tasks: [
        {
          task_type: "conversation",
          toolchain: { execution: "parallel", pipelines: [["transcriber", "llm", "synthesizer"]] },
          tools_config: {
            llm_agent: {
              agent_type: "simple_llm_agent",
              agent_flow_type: "streaming",
              llm_config: { provider: "openai", model: config.llmModel, max_tokens: 150, temperature: 1 },
            },
            synthesizer: {
              provider: "sarvam",
              provider_config: { voice: speaker, voice_id: speaker, model: "bulbul:v3", language },
              stream: true,
              buffer_size: 150,
              audio_format: "wav",
            },
            transcriber: {
              provider: "sarvam",
              model: "saaras:v3",
              language,
              stream: true,
              encoding: "linear16",
              sampling_rate: 16000,
              endpointing: 250,
            },
            input: { provider: config.telephonyProvider, format: "wav" },
            output: { provider: config.telephonyProvider, format: "wav" },
          },
          task_config: {
            call_terminate: 120,
            hangup_after_silence: 10,
            // Ends the call once the agent says goodbye. The prompt tells it when to do that.
            hangup_after_LLMCall: true,
            call_hangup_message: "धन्यवाद! आपका दिन शुभ हो। Goodbye!",
            interruptible_hangup_message: false,
          },
        },
      ],
    },
    agent_prompts: { task_1: { system_prompt: buildAgentPrompt(spec.scriptTemplate) } },
  };
}

export const RSVP_CATEGORY = "RSVP";
export const RSVP_ATTENDING = "Attending";
export const RSVP_GUEST_COUNT = "Guest_Count";

/** What Bolna should pull out of every finished call. */
export const RSVP_EXTRACTIONS = [
  {
    name: RSVP_ATTENDING,
    category: RSVP_CATEGORY,
    question:
      "Did the guest say they will attend the event? Answer only from what the guest said, not from what the assistant suggested. Use Maybe if they are unsure and Callback if they ask to be called later.",
    is_objective: true,
    objective_options: [
      { value: "Yes", condition: "The guest clearly said they will come." },
      { value: "No", condition: "The guest clearly said they cannot or will not come." },
      { value: "Maybe", condition: "The guest is unsure or said they will try." },
      { value: "Callback", condition: "The guest asked to be called again later." },
      { value: "NA", condition: "The guest never answered or the answer was unclear." },
    ],
    is_subjective: false,
    subjective_type: "text",
  },
  {
    name: RSVP_GUEST_COUNT,
    category: RSVP_CATEGORY,
    question:
      "How many people in total will attend, including the guest? Return only a number. Leave it empty if the guest did not say.",
    is_objective: false,
    is_subjective: true,
    subjective_type: "numeric",
  },
] as const;

/**
 * Creates or updates the Bolna agent for a campaign, so the voice and prompt picked in BakBak
 * also show up in the host's Bolna account.
 */
export function createBolnaAgentClient(config: BolnaAgentClientConfig) {
  const baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const fetchFn = config.fetchFn ?? fetch;

  async function send(method: "GET" | "POST" | "PUT", path: string, body?: unknown): Promise<Record<string, unknown>> {
    let response: Response;
    try {
      response = await fetchFn(`${baseUrl}${path}`, {
        method,
        headers: { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      });
    } catch (error) {
      throw new BolnaApiError(0, `Could not reach Bolna: ${error instanceof Error ? error.message : "network error"}`);
    }
    const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
    if (!response.ok) {
      const message = typeof payload?.message === "string" ? payload.message : `Bolna returned ${response.status}`;
      throw new BolnaApiError(response.status, message.slice(0, 500));
    }
    return payload ?? {};
  }

  return {
    /**
     * Teaches the agent to record who is coming and how many. Bolna fills these in after each call.
     * Returns false when Bolna refused, so the caller can say RSVPs will need a manual check.
     */
    async ensureExtractions(agentId: string): Promise<boolean> {
      try {
        for (const extraction of RSVP_EXTRACTIONS) {
          await send("POST", "/dispositions/", { agent_id: agentId, ...extraction });
        }
        return true;
      } catch (error) {
        logger.warn("Could not set up Bolna extractions", {
          agentId,
          reason: error instanceof Error ? error.message : "unknown",
        });
        return false;
      }
    },

    /** One call as Bolna sees it now, including the transcript and extractions once ready. */
    async getExecution(executionId: string): Promise<Record<string, unknown>> {
      return send("GET", `/executions/${encodeURIComponent(executionId)}`);
    },

    /** Returns the Bolna agent id, creating the agent on the first launch. */
    async upsertAgent(spec: BolnaAgentSpec): Promise<string> {
      const body = buildAgentConfig(config, spec);

      if (spec.existingAgentId) {
        await send("PUT", `/v2/agent/${encodeURIComponent(spec.existingAgentId)}`, body);
        logger.info("Updated Bolna agent", { agentId: spec.existingAgentId });
        return spec.existingAgentId;
      }

      const created = await send("POST", "/v2/agent", body);
      const agentId = created.agent_id;
      if (typeof agentId !== "string" || agentId.length === 0) {
        throw new BolnaApiError(502, "Bolna did not return an agent id");
      }
      logger.info("Created Bolna agent", { agentId });
      return agentId;
    },
  };
}

export type BolnaAgentClient = ReturnType<typeof createBolnaAgentClient>;
