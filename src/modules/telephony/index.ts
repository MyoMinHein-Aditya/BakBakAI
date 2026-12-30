export {
  createDemoTelephonyAdapter,
  type DemoTelephonyAdapterOptions,
} from "@/modules/telephony/demo.adapter";
export {
  buildBolnaUserData,
  createBolnaTelephonyAdapter,
  renderScript,
  type BolnaAdapterConfig,
} from "@/modules/telephony/bolna.adapter";
export { createSarvamTelephonyAdapter } from "@/modules/telephony/sarvam.adapter";
export {
  BolnaApiError,
  buildAgentConfig,
  buildAgentPrompt,
  createBolnaAgentClient,
  type BolnaAgentClient,
  type BolnaAgentSpec,
} from "@/modules/telephony/bolna.agent";
export {
  bolnaWebhookUrl,
  createBolnaAgentClientFromEnv,
  createTelephonyAdapter,
} from "@/modules/telephony/factory";
export type {
  CallEventContext,
  InitiateCallInput,
  InitiateCallResult,
  TelephonyAdapter,
  TelephonyMode,
} from "@/modules/telephony/telephony.types";
export {
  buildConnectBody,
  createExotelTelephonyAdapter,
  exotelStatusCallbackUrl,
  extractLegSids,
  hangupExotelCall,
  type ExotelAdapterConfig,
} from "@/modules/telephony/exotel.adapter";
