"use client";

import React from "react";
import type { CallPhase } from "./types";

interface AgentAvatarProps {
  agentName: string;
  agentGender?: "male" | "female" | string | null;
  agentImageUrl?: string | null;
  voiceLabel?: string | null;
  phase: CallPhase;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  const second = parts[1];
  if (!first) return "AI";
  if (!second) return first.slice(0, 2).toUpperCase();
  return `${first[0] ?? ""}${second[0] ?? ""}`.toUpperCase();
}

export function AgentAvatar({
  agentName,
  agentGender,
  agentImageUrl,
  voiceLabel,
  phase,
}: AgentAvatarProps) {
  const normalizedGender =
    agentGender?.toLowerCase() === "female"
      ? "Female"
      : agentGender?.toLowerCase() === "male"
        ? "Male"
        : null;

  const ringClass =
    phase === "speaking"
      ? "bakbak-ring-speaking"
      : phase === "listening"
        ? "bakbak-ring-listening"
        : phase === "waiting"
          ? "bakbak-ring-waiting"
          : phase === "connecting"
            ? "bakbak-ring-connecting"
            : "";

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 10,
      }}
    >
      <div
        style={{
          position: "relative",
          width: 124,
          height: 124,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {/* Outer animated ring */}
        <div
          aria-hidden="true"
          className={ringClass}
          style={{
            position: "absolute",
            inset: 0,
            borderRadius: "50%",
            border:
              phase === "connecting"
                ? "2.5px solid rgba(114, 28, 42, 0.2)"
                : phase === "speaking"
                  ? "2.5px solid rgba(114, 28, 42, 0.55)"
                  : phase === "listening" || phase === "waiting"
                    ? "2px solid rgba(28, 25, 23, 0.2)"
                    : "1.5px solid rgba(28, 25, 23, 0.1)",
            borderTopColor: phase === "connecting" ? "#721C2A" : undefined,
            transition: "border-color 0.25s ease",
          }}
        />

        {/* Secondary subtle halo for active speaking */}
        {phase === "speaking" ? (
          <div
            aria-hidden="true"
            className="bakbak-halo-speaking"
            style={{
              position: "absolute",
              inset: -8,
              borderRadius: "50%",
              border: "1.5px solid rgba(114, 28, 42, 0.22)",
            }}
          />
        ) : null}

        {/* Avatar circle */}
        <div
          style={{
            width: 104,
            height: 104,
            borderRadius: "50%",
            overflow: "hidden",
            background: "#FFFFFF",
            border: "1px solid rgba(28, 25, 23, 0.08)",
            boxShadow:
              phase === "speaking"
                ? "0 8px 28px rgba(114, 28, 42, 0.18)"
                : "0 6px 20px rgba(28, 25, 23, 0.08)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            transition: "box-shadow 0.25s ease",
          }}
        >
          {agentImageUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={agentImageUrl}
              alt={agentName}
              style={{ width: "100%", height: "100%", objectFit: "cover" }}
            />
          ) : (
            <div
              style={{
                width: "100%",
                height: "100%",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                background:
                  normalizedGender === "Female"
                    ? "radial-gradient(circle at 30% 30%, #FDF2F4 0%, #F5E6E8 100%)"
                    : "radial-gradient(circle at 30% 30%, #F7F5F2 0%, #EAE5DF 100%)",
                color: "#721C2A",
              }}
            >
              <span
                style={{
                  fontSize: 28,
                  fontWeight: 700,
                  letterSpacing: "-0.02em",
                  lineHeight: 1,
                }}
              >
                {getInitials(agentName)}
              </span>
            </div>
          )}
        </div>
      </div>

      <div style={{ textAlign: "center" }}>
        <div style={{ fontSize: 15, fontWeight: 600, color: "#1C1917" }}>
          {agentName}
        </div>
        {normalizedGender || voiceLabel ? (
          <div style={{ fontSize: 11.5, color: "#78716C", marginTop: 2 }}>
            {[normalizedGender ? `${normalizedGender} Agent` : null, voiceLabel]
              .filter(Boolean)
              .join(" · ")}
          </div>
        ) : null}
      </div>
    </div>
  );
}
