"use client";

import React from "react";
import { formatCallDuration } from "./types";

interface CallTimerProps {
  seconds: number;
  visible: boolean;
}

export function CallTimer({ seconds, visible }: CallTimerProps) {
  if (!visible) {
    return (
      <div style={{ fontSize: 12, color: "#78716C", minHeight: 18 }}>
        Browser Web Call · Free Test
      </div>
    );
  }
  return (
    <div
      aria-label="Call duration"
      style={{
        fontSize: 13,
        fontWeight: 600,
        fontVariantNumeric: "tabular-nums",
        color: "#57534E",
        minHeight: 18,
      }}
    >
      {formatCallDuration(seconds)}
    </div>
  );
}
