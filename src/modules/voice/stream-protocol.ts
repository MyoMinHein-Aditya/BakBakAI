import type { SampleRate } from "@/modules/voice/audio";
import { exotelOut, parseExotelMessage } from "@/modules/voice/exotel-protocol";

/** What the call session needs from one inbound frame, whichever telephony provider sent it. */
export type InboundEvent =
  | { kind: "start"; streamId: string | null; callId: string; sampleRate: string | number | null }
  | { kind: "media"; payload: string }
  | { kind: "stop"; reason?: string }
  | { kind: "connected" }
  | { kind: "ignored" };

/**
 * One provider's media-stream wire format. The session is written against this so Exotel and
 * Plivo share the same conversation logic. Audio is always base64 raw 16-bit little-endian PCM.
 */
export interface StreamProtocol {
  readonly provider: "exotel" | "plivo";
  /** Returns null for a malformed frame, which ends the call. */
  parse(raw: string): InboundEvent | null;
  media(streamId: string | null, payloadB64: string, rate: SampleRate): string;
  clear(streamId: string | null): string;
  /** Frame that asks the provider to stop the stream, or null if the provider has none. */
  stop(streamId: string | null): string | null;
}

export const exotelStreamProtocol: StreamProtocol = {
  provider: "exotel",
  parse(raw) {
    const msg = parseExotelMessage(raw);
    if (!msg) return null;
    switch (msg.kind) {
      case "start":
        return { kind: "start", streamId: msg.streamSid, callId: msg.callSid, sampleRate: msg.sampleRate };
      case "media":
        return { kind: "media", payload: msg.payload };
      case "stop":
        return msg.reason ? { kind: "stop", reason: msg.reason } : { kind: "stop" };
      case "connected":
        return { kind: "connected" };
      default:
        return { kind: "ignored" };
    }
  },
  media: (streamId, payloadB64) => exotelOut.media(streamId, payloadB64),
  clear: (streamId) => exotelOut.clear(streamId),
  stop: (streamId) => exotelOut.stop(streamId),
};
