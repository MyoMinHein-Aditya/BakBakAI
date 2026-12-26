"use client";

import React from "react";
import { CallStatus } from "./CallStatus";
import { CallTimer } from "./CallTimer";
import type { CallPhase } from "./types";

interface PhoneHeaderProps {
  guestName: string;
  phase: CallPhase;
  durationSeconds: number;
}

export function PhoneHeader({ guestName, phase, durationSeconds }: PhoneHeaderProps) {
  const showTimer = phase !== "idle";

  return (
    <header
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        textAlign: "center",
        gap: 6,
        paddingTop: 6,
      }}
    >
      <div
        style={{
          fontSize: 11.5,
          fontWeight: 600,
          letterSpacing: "0.06em",
          textTransform: "uppercase",
          color: "#78716C",
        }}
      >
        BakBak.ai — Web Call
      </div>
      <h3
        style={{
          margin: 0,
          fontSize: 24,
          fontWeight: 700,
          lineHeight: 1.2,
          color: "#1C1917",
          letterSpacing: "-0.02em",
          maxWidth: "100%",
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {guestName || "Test Guest"}
      </h3>
      <CallStatus phase={phase} />
      <CallTimer seconds={durationSeconds} visible={showTimer} />
    </header>
  );
}
