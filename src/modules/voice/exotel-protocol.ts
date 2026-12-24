import { z } from "zod";

/** Messages Exotel sends. Every value Exotel sends is a string, including numbers. */
const startSchema = z.object({
  event: z.literal("start"),
  start: z
    .object({
      stream_sid: z.string().optional(),
      call_sid: z.string().min(1),
      account_sid: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      custom_parameters: z.record(z.string(), z.string()).optional(),
      media_format: z
        .object({ encoding: z.string().optional(), sample_rate: z.union([z.string(), z.number()]).optional() })
        .partial()
        .optional(),
    })
    .passthrough(),
  stream_sid: z.string().optional(),
});
const mediaSchema = z.object({
  event: z.literal("media"),
  stream_sid: z.string().optional(),
  media: z.object({ payload: z.string(), chunk: z.string().optional(), timestamp: z.string().optional() }).passthrough(),
});
const stopSchema = z.object({
  event: z.literal("stop"),
  stop: z.object({ reason: z.string().optional(), call_sid: z.string().optional() }).passthrough().optional(),
});
const simpleSchema = z.object({ event: z.enum(["connected", "dtmf", "mark"]) }).passthrough();

export type ExotelInbound =
  | { kind: "connected" }
  | { kind: "start"; streamSid: string | null; callSid: string; sampleRate: string | number | null }
  | { kind: "media"; payload: string }
  | { kind: "stop"; reason: string | null }
  | { kind: "ignored" };

/** Parses one text frame. Returns null for malformed input (the caller closes the socket). */
export function parseExotelMessage(raw: string): ExotelInbound | null {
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
      streamSid: parsed.data.start.stream_sid ?? parsed.data.stream_sid ?? null,
      callSid: parsed.data.start.call_sid,
      sampleRate: parsed.data.start.media_format?.sample_rate ?? null,
    };
  }
  if (event === "media") {
    const parsed = mediaSchema.safeParse(json);
    return parsed.success ? { kind: "media", payload: parsed.data.media.payload } : null;
  }
  if (event === "stop") {
    const parsed = stopSchema.safeParse(json);
    return parsed.success ? { kind: "stop", reason: parsed.data.stop?.reason ?? null } : null;
  }
  if (event === "connected") return { kind: "connected" };
  return simpleSchema.safeParse(json).success ? { kind: "ignored" } : { kind: "ignored" };
}

export const exotelOut = {
  media: (streamSid: string | null, payloadB64: string) =>
    JSON.stringify({ event: "media", ...(streamSid ? { stream_sid: streamSid } : {}), media: { payload: payloadB64 } }),
  clear: (streamSid: string | null) =>
    JSON.stringify({ event: "clear", ...(streamSid ? { stream_sid: streamSid } : {}) }),
  stop: (streamSid: string | null) =>
    JSON.stringify({ event: "stop", ...(streamSid ? { stream_sid: streamSid } : {}) }),
};
