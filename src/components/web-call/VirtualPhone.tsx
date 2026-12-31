"use client";

import React, { useEffect, useRef, useState } from "react";
import { AgentAvatar } from "./AgentAvatar";
import { AudioWaveform } from "./AudioWaveform";
import { CallControls } from "./CallControls";
import { CallSummary } from "./CallSummary";
import { LiveTranscript } from "./LiveTranscript";
import { PhoneHeader } from "./PhoneHeader";
import {
  IDLE_AUDIO_LEVEL,
  mapStatusToPhase,
  type AudioLevelState,
  type TranscriptEntry,
  type VirtualPhoneProps,
  type WebCallController,
} from "./types";

declare global {
  interface Window {
    BakbakWebCall?: {
      startSession: (opts: Record<string, unknown>) => Promise<WebCallController>;
      isActive?: () => boolean;
      endActive?: () => void;
    };
  }
}

export function VirtualPhone({
  eventId,
  guestId = null,
  guestName = "Test Guest",
  agentName = "BakBak Voice Agent",
  agentGender = "male",
  agentImageUrl = null,
  voiceLabel = null,
  disabled = false,
  disabledReason = null,
  onDiagnosticsChange,
}: VirtualPhoneProps) {
  const [active, setActive] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [supportsSpeaker, setSupportsSpeaker] = useState(true);
  const [rawStatus, setRawStatus] = useState("Ready");
  const [error, setError] = useState<string | null>(null);
  const [transcript, setTranscript] = useState<TranscriptEntry[]>([]);
  const [diagnostics, setDiagnostics] = useState<Record<string, unknown> | null>(null);
  const [audioLevel, setAudioLevel] = useState<AudioLevelState>(IDLE_AUDIO_LEVEL);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [endReason, setEndReason] = useState<string | null>(null);

  const ctrlRef = useRef<WebCallController | null>(null);

  const phase = mapStatusToPhase(rawStatus, active, muted);

  useEffect(() => {
    if (!active || phase === "connecting") return;
    const timer = window.setInterval(() => {
      setDurationSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [active, phase]);

  useEffect(() => {
    return () => {
      if (ctrlRef.current) {
        ctrlRef.current.end();
        ctrlRef.current = null;
      }
    };
  }, []);

  async function handleStart() {
    const api = window.BakbakWebCall;
    if (!api || !eventId) {
      setError(disabledReason || "Select a demo event and wait for Web Call module to load.");
      return;
    }
    setError(null);
    setEndReason(null);
    setTranscript([]);
    setDurationSeconds(0);
    setAudioLevel(IDLE_AUDIO_LEVEL);
    setMuted(false);
    setSpeakerMuted(false);
    setRawStatus("Connecting");
    setActive(true);

    try {
      const ctrl = await api.startSession({
        eventId,
        guestId,
        onStatus: (s: string) => setRawStatus(s),
        onTranscript: (entry: TranscriptEntry) =>
          setTranscript((prev) => [...prev, entry]),
        onState: (st: Record<string, unknown>) => {
          setDiagnostics((prev) => {
            const next = { ...(prev ?? {}), ...st };
            onDiagnosticsChange?.(next);
            return next;
          });
        },
        onDiagnostics: (d: Record<string, unknown>) => {
          setDiagnostics((prev) => {
            const next = { ...(prev ?? {}), ...d };
            onDiagnosticsChange?.(next);
            return next;
          });
        },
        onAudioLevel: (lvl: AudioLevelState) => {
          setAudioLevel(lvl);
        },
        onError: (msg: string) => setError(msg),
        onEnded: (reason: string) => {
          ctrlRef.current = null;
          setActive(false);
          setMuted(false);
          setSpeakerMuted(false);
          setAudioLevel(IDLE_AUDIO_LEVEL);
          setEndReason(reason || "ENDED");
          setRawStatus("Call Ended");
        },
      });
      ctrlRef.current = ctrl;
      if (typeof ctrl.supportsSpeakerToggle === "function") {
        setSupportsSpeaker(ctrl.supportsSpeakerToggle());
      }
    } catch (err) {
      ctrlRef.current = null;
      setActive(false);
      setAudioLevel(IDLE_AUDIO_LEVEL);
      setRawStatus("Ready");
      setError(err instanceof Error ? err.message : "Failed to start Web Call");
    }
  }

  function handleToggleMute() {
    if (!ctrlRef.current) return;
    const next = !ctrlRef.current.isMuted();
    ctrlRef.current.setMuted(next);
    setMuted(next);
  }

  function handleToggleSpeaker() {
    if (!ctrlRef.current?.setSpeakerMuted || !ctrlRef.current?.isSpeakerMuted) return;
    const next = !ctrlRef.current.isSpeakerMuted();
    ctrlRef.current.setSpeakerMuted(next);
    setSpeakerMuted(next);
  }

  function handleHangUp() {
    ctrlRef.current?.end();
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        width: "100%",
        padding: "12px 0",
      }}
    >
      <style>{`
        @keyframes bakbakPulseDot {
          0%, 100% { transform: scale(1); opacity: 0.9; }
          50% { transform: scale(1.35); opacity: 0.45; }
        }
        @keyframes bakbakRingBreath {
          0%, 100% { transform: scale(1); opacity: 0.7; }
          50% { transform: scale(1.06); opacity: 0.3; }
        }
        @keyframes bakbakRingListen {
          0%, 100% { transform: scale(1); opacity: 0.8; }
          50% { transform: scale(1.08); opacity: 0.35; }
        }
        @keyframes bakbakRingSpeak {
          0%, 100% { transform: scale(1); opacity: 0.95; }
          50% { transform: scale(1.11); opacity: 0.4; }
        }
        @keyframes bakbakHaloSpeak {
          0%, 100% { transform: scale(1); opacity: 0.6; }
          50% { transform: scale(1.14); opacity: 0.12; }
        }
        @keyframes bakbakRingSpin {
          from { transform: rotate(0deg); }
          to { transform: rotate(360deg); }
        }
        .bakbak-ring-waiting { animation: bakbakRingBreath 2.4s ease-in-out infinite; }
        .bakbak-ring-listening { animation: bakbakRingListen 1.8s ease-in-out infinite; }
        .bakbak-ring-speaking { animation: bakbakRingSpeak 1.1s ease-in-out infinite; }
        .bakbak-halo-speaking { animation: bakbakHaloSpeak 1.1s ease-in-out infinite; }
        .bakbak-ring-connecting { animation: bakbakRingSpin 1.1s linear infinite; }
        .bakbak-phone-btn:hover:not(:disabled),
        .bakbak-call-start-btn:hover:not(:disabled) {
          transform: translateY(-1px);
          filter: brightness(0.96);
        }
        .bakbak-phone-btn:active:not(:disabled),
        .bakbak-call-start-btn:active:not(:disabled) {
          transform: scale(0.96);
        }
      `}</style>

      {/* Matte Black Smartphone Bezel */}
      <div
        aria-label="BakBak.ai Virtual Phone"
        style={{
          width: "100%",
          maxWidth: 368,
          background: "#141416",
          borderRadius: 46,
          padding: 12,
          boxShadow:
            "0 28px 60px rgba(17, 17, 19, 0.22), 0 8px 20px rgba(17, 17, 19, 0.12), inset 0 0 0 1px rgba(255, 255, 255, 0.08)",
        }}
      >
        {/* Inner Phone Screen */}
        <div
          style={{
            background: "#FAF7F2",
            borderRadius: 36,
            minHeight: 620,
            padding: "14px 20px 24px",
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-between",
            alignItems: "center",
            gap: 16,
            position: "relative",
            overflow: "hidden",
          }}
        >
          {/* Subtle Dynamic Island / Speaker Pill */}
          <div
            aria-hidden="true"
            style={{
              width: 84,
              height: 20,
              borderRadius: 999,
              background: "#141416",
              marginBottom: 4,
              flexShrink: 0,
            }}
          />

          {/* Top Section */}
          <PhoneHeader
            guestName={guestName || "Test Guest"}
            phase={phase}
            durationSeconds={durationSeconds}
          />

          {/* Center Avatar & Waveform */}
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 18,
              flex: 1,
              width: "100%",
              padding: "8px 0",
            }}
          >
            <AgentAvatar
              agentName={agentName || "BakBak Agent"}
              agentGender={agentGender}
              agentImageUrl={agentImageUrl}
              voiceLabel={voiceLabel}
              phase={phase}
            />

            <AudioWaveform audioLevel={audioLevel} phase={phase} />

            {error ? (
              <div
                role="alert"
                style={{
                  width: "100%",
                  padding: "8px 12px",
                  borderRadius: 12,
                  background: "#FEF2F2",
                  border: "1px solid #FECACA",
                  color: "#B91C1C",
                  fontSize: 12,
                  textAlign: "center",
                }}
              >
                {error}
              </div>
            ) : null}

            <LiveTranscript entries={transcript} />

            {phase === "ended" ? (
              <CallSummary
                durationSeconds={durationSeconds}
                messageCount={transcript.length}
                endReason={endReason}
              />
            ) : null}
          </div>

          {/* Bottom Call Controls */}
          <div style={{ width: "100%", paddingTop: 4 }}>
            <CallControls
              phase={phase}
              muted={muted}
              speakerMuted={speakerMuted}
              supportsSpeaker={supportsSpeaker}
              disabled={disabled || !eventId}
              onStart={() => void handleStart()}
              onToggleMute={handleToggleMute}
              onToggleSpeaker={handleToggleSpeaker}
              onHangUp={handleHangUp}
            />
          </div>
        </div>
      </div>

      {/* Unobtrusive Diagnostics Outside Phone Frame */}
      {diagnostics ? (
        <details style={{ marginTop: 14, width: "100%", maxWidth: 368 }}>
          <summary
            style={{
              fontSize: 12,
              fontWeight: 600,
              color: "#64748B",
              cursor: "pointer",
              textAlign: "center",
            }}
          >
            Web Call Diagnostics ({String(diagnostics.executionMode ?? "BROWSER_WEB_TEST")})
          </summary>
          <pre
            style={{
              marginTop: 8,
              padding: 10,
              background: "#F8FAFC",
              border: "1px solid #E2E8F0",
              borderRadius: 10,
              fontSize: 11,
              overflow: "auto",
              maxHeight: 200,
            }}
          >
            {JSON.stringify(diagnostics, null, 2)}
          </pre>
        </details>
      ) : null}
    </div>
  );
}
