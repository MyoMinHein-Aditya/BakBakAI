"use client";

import React from "react";
import type { CallPhase } from "./types";

interface CallControlsProps {
  phase: CallPhase;
  muted: boolean;
  speakerMuted: boolean;
  supportsSpeaker: boolean;
  disabled?: boolean;
  onStart: () => void;
  onToggleMute: () => void;
  onToggleSpeaker: () => void;
  onHangUp: () => void;
}

export function CallControls({
  phase,
  muted,
  speakerMuted,
  supportsSpeaker,
  disabled,
  onStart,
  onToggleMute,
  onToggleSpeaker,
  onHangUp,
}: CallControlsProps) {
  const isActive =
    phase === "connecting" ||
    phase === "waiting" ||
    phase === "listening" ||
    phase === "speaking" ||
    phase === "muted";
  const isConnecting = phase === "connecting";

  if (!isActive) {
    return (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          gap: 10,
          width: "100%",
        }}
      >
        <button
          type="button"
          disabled={disabled}
          onClick={onStart}
          className="bakbak-call-start-btn"
          style={{
            width: "100%",
            maxWidth: 240,
            height: 48,
            borderRadius: 999,
            border: "none",
            background: disabled ? "#D6D3D1" : "#721C2A",
            color: "#FFFFFF",
            fontSize: 14.5,
            fontWeight: 600,
            cursor: disabled ? "not-allowed" : "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            boxShadow: disabled ? "none" : "0 8px 20px rgba(114, 28, 42, 0.24)",
            transition: "transform 0.15s ease, background-color 0.15s ease, opacity 0.15s ease",
          }}
        >
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z" />
          </svg>
          <span>{phase === "ended" ? "Start New Web Call" : "Start Web Call"}</span>
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 20,
        width: "100%",
        paddingTop: 4,
      }}
    >
      {/* Mute / Unmute */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
        <button
          type="button"
          disabled={isConnecting}
          onClick={onToggleMute}
          aria-label={muted ? "Unmute microphone" : "Mute microphone"}
          aria-pressed={muted}
          className="bakbak-phone-btn"
          style={{
            width: 54,
            height: 54,
            borderRadius: "50%",
            border: muted ? "1px solid #1C1917" : "1px solid #E7E5E4",
            background: muted ? "#1C1917" : "#FFFFFF",
            color: muted ? "#FFFFFF" : "#1C1917",
            cursor: isConnecting ? "not-allowed" : "pointer",
            opacity: isConnecting ? 0.5 : 1,
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 4px 12px rgba(28, 25, 23, 0.06)",
            transition: "all 0.15s ease",
          }}
        >
          {muted ? (
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <line x1="1" y1="1" x2="23" y2="23" />
              <path d="M9 9v3a3 3 0 0 0 5.12 2.12M15 9.34V4a3 3 0 0 0-5.94-.6" />
              <path d="M17 16.95A7 7 0 0 1 5 12v-2m14 0v2a7 7 0 0 1-.11 1.23" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
          ) : (
            <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
              <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
              <line x1="12" y1="19" x2="12" y2="23" />
              <line x1="8" y1="23" x2="16" y2="23" />
            </svg>
          )}
        </button>
        <span style={{ fontSize: 11, fontWeight: 500, color: "#57534E" }}>
          {muted ? "Muted" : "Mute"}
        </span>
      </div>

      {/* Hang Up */}
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
        <button
          type="button"
          onClick={onHangUp}
          aria-label="Hang up call"
          className="bakbak-phone-btn"
          style={{
            width: 64,
            height: 64,
            borderRadius: "50%",
            border: "none",
            background: "#DC2626",
            color: "#FFFFFF",
            cursor: "pointer",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            boxShadow: "0 10px 24px rgba(220, 38, 38, 0.32)",
            transition: "transform 0.15s ease, background-color 0.15s ease",
          }}
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M10.68 13.31a16 16 0 0 0 3.41 2.6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7 2 2 0 0 1 1.72 2v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.42 19.42 0 0 1-3.33-2.67m-2.67-3.34a19.79 19.79 0 0 1-3.07-8.63A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91" />
            <line x1="23" y1="1" x2="1" y2="23" />
          </svg>
        </button>
        <span style={{ fontSize: 11, fontWeight: 600, color: "#B91C1C" }}>
          End
        </span>
      </div>

      {/* Speaker (only if supported) */}
      {supportsSpeaker ? (
        <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
          <button
            type="button"
            disabled={isConnecting}
            onClick={onToggleSpeaker}
            aria-label={speakerMuted ? "Unmute speaker" : "Mute speaker"}
            aria-pressed={!speakerMuted}
            className="bakbak-phone-btn"
            style={{
              width: 54,
              height: 54,
              borderRadius: "50%",
              border: speakerMuted ? "1px solid #E7E5E4" : "1px solid #1C1917",
              background: speakerMuted ? "#FFFFFF" : "#1C1917",
              color: speakerMuted ? "#78716C" : "#FFFFFF",
              cursor: isConnecting ? "not-allowed" : "pointer",
              opacity: isConnecting ? 0.5 : 1,
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              boxShadow: "0 4px 12px rgba(28, 25, 23, 0.06)",
              transition: "all 0.15s ease",
            }}
          >
            {speakerMuted ? (
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <line x1="23" y1="9" x2="17" y2="15" />
                <line x1="17" y1="9" x2="23" y2="15" />
              </svg>
            ) : (
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" />
                <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
                <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
              </svg>
            )}
          </button>
          <span style={{ fontSize: 11, fontWeight: 500, color: "#57534E" }}>
            {speakerMuted ? "Speaker Off" : "Speaker"}
          </span>
        </div>
      ) : null}
    </div>
  );
}
