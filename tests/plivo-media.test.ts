import { describe, expect, it, vi } from "vitest";
import { buildPlivoAnswerXml, plivoStreamToken, verifyPlivoStreamToken } from "@/modules/telephony/plivo.adapter";
import { plivoStreamProtocol } from "@/modules/voice/plivo-protocol";
import { exotelStreamProtocol } from "@/modules/voice/stream-protocol";
import { CallSession, type SessionDeps } from "@/modules/voice/session";

describe("plivo stream protocol", () => {
  it("parses start, reads the call uuid and sample rate", () => {
    const frame = JSON.stringify({
      event: "start",
      start: { streamId: "ST1", callId: "CALL-UUID", mediaFormat: { encoding: "audio/x-l16", sampleRate: 16000 } },
    });
    expect(plivoStreamProtocol.parse(frame)).toEqual({
      kind: "start",
      streamId: "ST1",
      callId: "CALL-UUID",
      sampleRate: 16000,
    });
  });

  it("passes inbound media and ignores outbound echo", () => {
    const inbound = JSON.stringify({ event: "media", media: { payload: "AAAA", track: "inbound" } });
    const outbound = JSON.stringify({ event: "media", media: { payload: "AAAA", track: "outbound" } });
    expect(plivoStreamProtocol.parse(inbound)).toEqual({ kind: "media", payload: "AAAA" });
    expect(plivoStreamProtocol.parse(outbound)).toEqual({ kind: "ignored" });
  });

  it("rejects junk and malformed start frames", () => {
    expect(plivoStreamProtocol.parse("not json")).toBeNull();
    expect(plivoStreamProtocol.parse(JSON.stringify({ event: "start", start: {} }))).toBeNull();
    expect(plivoStreamProtocol.parse(JSON.stringify({ event: "dtmf" }))).toEqual({ kind: "ignored" });
  });

  it("encodes playAudio and clearAudio in Plivo's shape", () => {
    expect(JSON.parse(plivoStreamProtocol.media("ST1", "BBBB", 16000))).toEqual({
      event: "playAudio",
      media: { contentType: "audio/x-l16", sampleRate: 16000, payload: "BBBB" },
    });
    expect(JSON.parse(plivoStreamProtocol.clear("ST1"))).toEqual({ event: "clearAudio", streamId: "ST1" });
    expect(plivoStreamProtocol.stop("ST1")).toBeNull();
  });

  it("keeps the Exotel wire format unchanged through the shared interface", () => {
    expect(JSON.parse(exotelStreamProtocol.media("S1", "CC", 8000))).toEqual({
      event: "media",
      stream_sid: "S1",
      media: { payload: "CC" },
    });
    expect(exotelStreamProtocol.parse(JSON.stringify({ event: "stop", stop: {} }))).toEqual({ kind: "stop" });
  });
});

describe("plivo stream authentication", () => {
  it("accepts a token made for the same request id and rejects others", () => {
    const token = plivoStreamToken("secret-token", "REQ-123456");
    expect(verifyPlivoStreamToken("secret-token", "REQ-123456", token)).toBe(true);
    expect(verifyPlivoStreamToken("secret-token", "REQ-999999", token)).toBe(false);
    expect(verifyPlivoStreamToken("other-token", "REQ-123456", token)).toBe(false);
    expect(verifyPlivoStreamToken("secret-token", "REQ-123456", "")).toBe(false);
    expect(verifyPlivoStreamToken("secret-token", "", token)).toBe(false);
  });

  it("answer XML points the stream at the given URL, escaped", () => {
    const xml = buildPlivoAnswerXml("wss://app.test/api/voice/plivo/media?request_uuid=R1&sig=abc");
    expect(xml).toContain('contentType="audio/x-l16;rate=16000"');
    expect(xml).toContain("request_uuid=R1&amp;sig=abc");
  });
});

function makePlivoSession(over: Partial<SessionDeps> = {}) {
  const sent: string[] = [];
  const stt = { sendAudio: vi.fn(), close: vi.fn() };
  const loadCall = vi.fn(async () => ({ attemptId: "A9", systemPrompt: "sys", openingLine: "नमस्ते।" }));
  const deps: SessionDeps = {
    protocol: plivoStreamProtocol,
    guestSpeaksFirst: false,
    providerCallKey: "REQ-KEY",
    send: (t) => sent.push(t),
    closeSocket: vi.fn(),
    loadCall,
    markAnswered: vi.fn(async () => undefined),
    markEnded: vi.fn(async () => undefined),
    finish: vi.fn(async () => undefined),
    hangup: vi.fn(async () => undefined),
    openStt: () => stt,
    speak: (_r, _t, onPcm) => {
      onPcm(Buffer.alloc(640), true);
      return { done: Promise.resolve(), cancel: vi.fn() };
    },
    chat: async () => "ठीक है।",
    maxCallSeconds: 60,
    ...over,
  };
  return { session: new CallSession(deps), deps, sent, loadCall };
}

describe("plivo call session", () => {
  it("looks the call up by the stored request id, not the stream's call uuid", async () => {
    const { session, deps, sent, loadCall } = makePlivoSession();
    await session.onMessage(
      JSON.stringify({
        event: "start",
        start: { streamId: "ST1", callId: "CALL-UUID", mediaFormat: { sampleRate: 16000 } },
      })
    );
    expect(loadCall).toHaveBeenCalledWith("REQ-KEY");
    expect(deps.markAnswered).toHaveBeenCalledTimes(1);
    expect(sent.some((frame) => frame.includes('"event":"playAudio"'))).toBe(true);
  });

  it("hangs up with the CallUUID from the stream and saves the outcome under the request id", async () => {
    const { session, deps } = makePlivoSession();
    await session.onMessage(
      JSON.stringify({ event: "start", start: { streamId: "ST1", callId: "CALL-UUID", mediaFormat: { sampleRate: 16000 } } })
    );
    await session.end("MAX_DURATION_REACHED");
    expect(deps.hangup).toHaveBeenCalledWith("CALL-UUID");
    expect(deps.finish).toHaveBeenCalledWith(expect.objectContaining({ callSid: "REQ-KEY", attemptId: "A9" }));
  });
});
