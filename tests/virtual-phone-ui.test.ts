import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AgentAvatar } from "@/components/web-call/AgentAvatar";
import { AudioWaveform } from "@/components/web-call/AudioWaveform";
import { CallControls } from "@/components/web-call/CallControls";
import { CallSummary } from "@/components/web-call/CallSummary";
import { LiveTranscript } from "@/components/web-call/LiveTranscript";
import { VirtualPhone } from "@/components/web-call/VirtualPhone";
import {
  IDLE_AUDIO_LEVEL,
  formatCallDuration,
  mapStatusToPhase,
} from "@/components/web-call/types";

describe("Virtual Smartphone Web Call UI", () => {
  it("maps Web Call backend/bridge statuses to Virtual Phone call phases accurately", () => {
    expect(mapStatusToPhase("Ready", false, false)).toBe("idle");
    expect(mapStatusToPhase("Requesting microphone permission…", true, false)).toBe("connecting");
    expect(mapStatusToPhase("Initializing secure Web Call session…", true, false)).toBe("connecting");
    expect(mapStatusToPhase("Connecting to Voice Bridge…", true, false)).toBe("connecting");
    expect(mapStatusToPhase("Waiting for you", true, false)).toBe("waiting");
    expect(mapStatusToPhase("Listening", true, false)).toBe("listening");
    expect(mapStatusToPhase("Agent Speaking", true, false)).toBe("speaking");
    expect(mapStatusToPhase("Listening", true, true)).toBe("muted");
    expect(mapStatusToPhase("Ended (USER_ENDED)", false, false)).toBe("ended");
    expect(mapStatusToPhase("Call Ended", false, false)).toBe("ended");
  });

  it("formats call duration into MM:SS", () => {
    expect(formatCallDuration(0)).toBe("00:00");
    expect(formatCallDuration(9)).toBe("00:09");
    expect(formatCallDuration(65)).toBe("01:05");
    expect(formatCallDuration(600)).toBe("10:00");
  });

  it("renders VirtualPhone in idle state with guest name, agent avatar, waveform, and Start Web Call button", () => {
    const html = renderToStaticMarkup(
      React.createElement(VirtualPhone, {
        eventId: "evt-1",
        guestId: "guest-1",
        guestName: "Sunita",
        agentName: "Kavya",
        agentGender: "female",
        voiceLabel: "kavya_hi_conversational",
      })
    );

    expect(html).toContain("BakBak.ai — Web Call");
    expect(html).toContain("Sunita");
    expect(html).toContain("Ready to Call");
    expect(html).toContain("Kavya");
    expect(html).toContain("Female Agent");
    expect(html).toContain("Audio idle");
    expect(html).toContain("Start Web Call");
  });

  it("renders AgentAvatar with configured image or initials and phase ring class", () => {
    const imgHtml = renderToStaticMarkup(
      React.createElement(AgentAvatar, {
        agentName: "Shubh",
        agentGender: "male",
        agentImageUrl: "https://example.com/shubh.png",
        phase: "speaking",
      })
    );
    expect(imgHtml).toContain("https://example.com/shubh.png");
    expect(imgHtml).toContain("bakbak-ring-speaking");
    expect(imgHtml).toContain("Male Agent");

    const initHtml = renderToStaticMarkup(
      React.createElement(AgentAvatar, {
        agentName: "Priya Sharma",
        agentGender: "female",
        phase: "waiting",
      })
    );
    expect(initHtml).toContain("PS");
    expect(initHtml).toContain("bakbak-ring-waiting");
  });

  it("renders AudioWaveform distinguishing guest audio from agent audio without fake bars when idle", () => {
    const idleHtml = renderToStaticMarkup(
      React.createElement(AudioWaveform, {
        audioLevel: IDLE_AUDIO_LEVEL,
        phase: "waiting",
      })
    );
    expect(idleHtml).toContain("Say hello to start");

    const agentHtml = renderToStaticMarkup(
      React.createElement(AudioWaveform, {
        audioLevel: {
          source: "agent",
          level: 0.7,
          guestLevel: 0,
          agentLevel: 0.7,
          bars: Array.from({ length: 16 }, () => 0.7),
        },
        phase: "speaking",
      })
    );
    expect(agentHtml).toContain("Agent speaking");

    const guestHtml = renderToStaticMarkup(
      React.createElement(AudioWaveform, {
        audioLevel: {
          source: "guest",
          level: 0.6,
          guestLevel: 0.6,
          agentLevel: 0,
          bars: Array.from({ length: 16 }, () => 0.6),
        },
        phase: "listening",
      })
    );
    expect(guestHtml).toContain("You speaking");
  });

  it("renders CallControls with Mute, Hang Up, and Speaker when active, and hides Speaker if unsupported", () => {
    const activeHtml = renderToStaticMarkup(
      React.createElement(CallControls, {
        phase: "listening",
        muted: false,
        speakerMuted: false,
        supportsSpeaker: true,
        onStart: vi.fn(),
        onToggleMute: vi.fn(),
        onToggleSpeaker: vi.fn(),
        onHangUp: vi.fn(),
      })
    );
    expect(activeHtml).toContain("Mute microphone");
    expect(activeHtml).toContain("Hang up call");
    expect(activeHtml).toContain("Mute speaker");

    const noSpeakerHtml = renderToStaticMarkup(
      React.createElement(CallControls, {
        phase: "listening",
        muted: true,
        speakerMuted: false,
        supportsSpeaker: false,
        onStart: vi.fn(),
        onToggleMute: vi.fn(),
        onToggleSpeaker: vi.fn(),
        onHangUp: vi.fn(),
      })
    );
    expect(noSpeakerHtml).toContain("Unmute microphone");
    expect(noSpeakerHtml).toContain("Muted");
    expect(noSpeakerHtml).not.toContain("Mute speaker");
  });

  it("renders LiveTranscript and CallSummary cleanly", () => {
    const transcriptHtml = renderToStaticMarkup(
      React.createElement(LiveTranscript, {
        entries: [
          { role: "user", text: "Hello" },
          { role: "assistant", text: "Namaste Sunita ji!" },
        ],
      })
    );
    expect(transcriptHtml).toContain("Namaste Sunita ji!");
    expect(transcriptHtml).toContain("Transcript (2)");

    const summaryHtml = renderToStaticMarkup(
      React.createElement(CallSummary, {
        durationSeconds: 42,
        messageCount: 4,
        endReason: "USER_ENDED",
      })
    );
    expect(summaryHtml).toContain("Session Summary");
    expect(summaryHtml).toContain("00:42");
    expect(summaryHtml).toContain("4 turns");
    expect(summaryHtml).toContain("USER_ENDED");
  });
});
