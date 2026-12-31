"use client";

import React from "react";
import type { AudioLevelState, CallPhase } from "./types";

interface AudioWaveformProps {
  audioLevel: AudioLevelState;
  phase: CallPhase;
}

export function AudioWaveform({ audioLevel, phase }: AudioWaveformProps) {
  const isStopped = phase === "idle" || phase === "ended" || phase === "muted";
  const source = isStopped ? "idle" : audioLevel.source;
  const bars = audioLevel.bars && audioLevel.bars.length === 16
    ? audioLevel.bars
    : Array.from({ length: 16 }, () => 0);

  const label =
    phase === "muted"
      ? "Microphone muted"
      : phase === "connecting"
        ? "Connecting audio…"
        : source === "agent"
          ? "Agent speaking"
          : source === "guest"
            ? "You speaking"
            : phase === "waiting"
              ? "Say hello to start"
              : phase === "listening"
                ? "Listening for your voice"
                : phase === "ended"
                  ? "Audio stopped"
                  : "Audio idle";

  const barColor =
    source === "agent"
      ? "#721C2A"
      : source === "guest"
        ? "#1C1917"
        : "#D6D3D1";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 8,
        width: "100%",
        padding: "8px 0",
      }}
    >
      <div
        aria-label={`Audio waveform: ${label}`}
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 4,
          height: 36,
          width: "100%",
          maxWidth: 216,
        }}
      >
        {bars.map((val, idx) => {
          const clamped = isStopped ? 0 : Math.max(0, Math.min(1, val));
          const heightPx = Math.round(4 + clamped * 28);
          return (
            <span
              key={idx}
              style={{
                width: 4,
                height: `${heightPx}px`,
                borderRadius: 999,
                background: barColor,
                opacity: source === "idle" ? 0.55 : 0.45 + clamped * 0.55,
                transition: "height 65ms ease-out, background-color 180ms ease",
              }}
            />
          );
        })}
      </div>
      <div
        style={{
          fontSize: 11.5,
          fontWeight: 500,
          color:
            source === "agent"
              ? "#721C2A"
              : source === "guest"
                ? "#1C1917"
                : "#78716C",
          minHeight: 16,
        }}
      >
        {label}
      </div>
    </div>
  );
}
