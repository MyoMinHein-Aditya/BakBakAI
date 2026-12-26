"use client";

import React from "react";
import type { CallPhase } from "./types";

interface CallStatusProps {
  phase: CallPhase;
  rawStatus?: string;
}

const PHASE_LABELS: Record<CallPhase, string> = {
  idle: "Ready to Call",
  connecting: "Connecting",
  waiting: "Waiting for you",
  listening: "Listening",
  speaking: "Agent Speaking",
  muted: "Muted",
  ended: "Call Ended",
};

export function CallStatus({ phase }: CallStatusProps) {
  const label = PHASE_LABELS[phase];

  const dotColor =
    phase === "speaking"
      ? "#721C2A"
      : phase === "listening" || phase === "waiting"
        ? "#15803D"
        : phase === "connecting"
          ? "#B45309"
          : phase === "muted"
            ? "#DC2626"
            : "#78716C";

  const bgColor =
    phase === "speaking"
      ? "rgba(114, 28, 42, 0.08)"
      : phase === "listening" || phase === "waiting"
        ? "rgba(21, 128, 61, 0.08)"
        : phase === "connecting"
          ? "rgba(180, 83, 9, 0.08)"
          : phase === "muted"
            ? "rgba(220, 38, 38, 0.08)"
            : "rgba(120, 113, 108, 0.08)";

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "4px 12px",
        borderRadius: 999,
        background: bgColor,
        fontSize: 12,
        fontWeight: 600,
        color: "#1C1917",
        letterSpacing: "0.01em",
      }}
    >
      <span
        style={{
          width: 7,
          height: 7,
          borderRadius: "50%",
          background: dotColor,
          display: "inline-block",
          animation:
            phase === "connecting" || phase === "waiting" || phase === "speaking"
              ? "bakbakPulseDot 1.6s ease-in-out infinite"
              : "none",
        }}
      />
      <span>{label}</span>
    </div>
  );
}
