import { z } from "zod";
import type { SampleRate } from "@/modules/voice/audio";
import type { InboundEvent, StreamProtocol } from "@/modules/voice/stream-protocol";

/**
 * Plivo bidirectional streams send JSON text frames. Audio is raw L16 PCM, the same format as
 * Exotel, at the rate fixed in the answer XML (16000 Hz). Plivo marks each frame with its track,
 * and we only act on what the guest says ("inbound"), never on our own audio echoed back.
 */
const startSchema = z.object({
  event: z.literal("start"),
  streamId: z.string().optional(),
  start: z
    .object({
      streamId: z.string().optional(),
      callId: z.string().min(1),
      mediaFormat: z
        .object({ encoding: z.string().optional(), sampleRate: z.union([z.string(), z.number()]).optional() })
        .passthrough()
        .optional(),
    })
    .passthrough(),
});

const mediaSchema = z.object({
  event: z.literal("media"),
  media: z.object({ payload: z.string(), track: z.string().optional() }).passthrough(),
});

export const plivoStreamProtocol: StreamProtocol = {
  provider: "plivo",
  parse(raw): InboundEvent | null {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return null;
    }
    const event = (json as { event?: unknown } | null)?.event;
    if (event === "start") {
      const parsed = startSchema.safeParse(json);
      if (!parsed.success) return null;
      return {
        kind: "start",
        streamId: parsed.data.start.streamId ?? parsed.data.streamId ?? null,
        callId: parsed.data.start.callId,
        sampleRate: parsed.data.start.mediaFormat?.sampleRate ?? null,
      };
    }
    if (event === "media") {
      const parsed = mediaSchema.safeParse(json);
      if (!parsed.success) return null;
      if (parsed.data.media.track && parsed.data.media.track !== "inbound") return { kind: "ignored" };
      return { kind: "media", payload: parsed.data.media.payload };
    }
    return { kind: "ignored" };
  },

  media(_streamId, payloadB64, rate: SampleRate) {
    return JSON.stringify({
      event: "playAudio",
      media: { contentType: "audio/x-l16", sampleRate: rate, payload: payloadB64 },
    });
  },

  clear(streamId) {
    return JSON.stringify({ event: "clearAudio", ...(streamId ? { streamId } : {}) });
  },

  // Plivo ends a stream when the call ends, so there is no frame to send.
  stop() {
    return null;
  },
};
