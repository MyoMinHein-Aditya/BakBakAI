"use client";

import React from "react";
import { formatCallDuration } from "./types";

interface CallSummaryProps {
  durationSeconds: number;
  messageCount: number;
  endReason?: string | null;
}

export function CallSummary({
  durationSeconds,
  messageCount,
  endReason,
}: CallSummaryProps) {
  return (
    <div
      style={{
        width: "100%",
        padding: "10px 14px",
        borderRadius: 14,
        background: "#FFFFFF",
        border: "1px solid rgba(28, 25, 23, 0.08)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 10,
        fontSize: 12,
        color: "#57534E",
      }}
    >
      <div>
        <div style={{ fontWeight: 600, color: "#1C1917" }}>Session Summary</div>
        <div style={{ fontSize: 11, color: "#78716C", marginTop: 1 }}>
          {endReason ? `Ended: ${endReason}` : "No credits charged"}
        </div>
      </div>
      <div style={{ textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
        <div style={{ fontWeight: 600, color: "#1C1917" }}>
          {formatCallDuration(durationSeconds)}
        </div>
        <div style={{ fontSize: 11, color: "#78716C" }}>
          {messageCount} {messageCount === 1 ? "turn" : "turns"}
        </div>
      </div>
    </div>
  );
}
