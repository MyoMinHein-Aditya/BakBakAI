"use client";

import React, { useEffect, useRef, useState } from "react";
import type { TranscriptEntry } from "./types";

interface LiveTranscriptProps {
  entries: TranscriptEntry[];
}

export function LiveTranscript({ entries }: LiveTranscriptProps) {
  const [expanded, setExpanded] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (expanded && scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [entries, expanded]);

  const latest = entries[entries.length - 1];
  if (!latest) {
    return null;
  }

  return (
    <div
      style={{
        width: "100%",
        borderRadius: 16,
        background: "#FFFFFF",
        border: "1px solid rgba(28, 25, 23, 0.08)",
        boxShadow: "0 2px 10px rgba(28, 25, 23, 0.04)",
        overflow: "hidden",
      }}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        style={{
          width: "100%",
          padding: "9px 12px",
          background: "transparent",
          border: "none",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <div style={{ minWidth: 0, flex: 1 }}>
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              color: latest.role === "assistant" ? "#721C2A" : "#1C1917",
              marginRight: 6,
            }}
          >
            {latest.role === "assistant" ? "AI" : "You"}
          </span>
          <span
            style={{
              fontSize: 12,
              color: "#44403C",
              whiteSpace: expanded ? "normal" : "nowrap",
              overflow: "hidden",
              textOverflow: "ellipsis",
              display: expanded ? "none" : "inline-block",
              maxWidth: "100%",
              verticalAlign: "bottom",
            }}
          >
            {latest.text}
          </span>
          {expanded ? (
            <span style={{ fontSize: 11.5, fontWeight: 600, color: "#57534E" }}>
              Live Transcript ({entries.length})
            </span>
          ) : null}
        </div>
        <span style={{ fontSize: 11, fontWeight: 600, color: "#78716C", flexShrink: 0 }}>
          {expanded ? "Hide" : `Transcript (${entries.length})`}
        </span>
      </button>

      {expanded ? (
        <div
          ref={scrollRef}
          style={{
            maxHeight: 150,
            overflowY: "auto",
            padding: "4px 12px 12px",
            display: "flex",
            flexDirection: "column",
            gap: 8,
            borderTop: "1px solid rgba(28, 25, 23, 0.06)",
          }}
        >
          {entries.map((item, idx) => {
            const isAssistant = item.role === "assistant";
            return (
              <div
                key={idx}
                style={{
                  alignSelf: isAssistant ? "flex-start" : "flex-end",
                  maxWidth: "86%",
                  padding: "8px 11px",
                  borderRadius: isAssistant ? "12px 12px 12px 4px" : "12px 12px 4px 12px",
                  background: isAssistant ? "#F3EFEA" : "#721C2A",
                  color: isAssistant ? "#1C1917" : "#FFFFFF",
                  fontSize: 12.5,
                  lineHeight: 1.4,
                }}
              >
                {item.text}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
