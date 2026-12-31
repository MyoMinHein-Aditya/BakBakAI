"use client";

import React from "react";

export default function SuperAdminError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <div
      style={{
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        background: "#FAF9F6",
        color: "#111113",
        padding: 24,
        fontFamily: "Inter, system-ui, sans-serif",
      }}
    >
      <div
        style={{
          maxWidth: 480,
          background: "#FFFFFF",
          border: "1px solid #E6E6E6",
          borderRadius: 12,
          padding: 28,
        }}
      >
        <h1
          style={{
            margin: "0 0 8px",
            fontFamily: "'Crimson Pro', Georgia, serif",
            fontSize: 28,
            fontWeight: 600,
            color: "#721C2A",
          }}
        >
          Super Admin View Error
        </h1>
        <p style={{ margin: "0 0 16px", fontSize: 14, color: "#4A4A4A", lineHeight: 1.5 }}>
          {error?.message || "A client-side error occurred. If the server was recently rebuilt, reload the page to fetch the latest assets."}
        </p>
        <div style={{ display: "flex", gap: 10 }}>
          <button
            type="button"
            onClick={() => window.location.reload()}
            style={{
              height: 40,
              padding: "0 16px",
              borderRadius: 8,
              border: "none",
              background: "#721C2A",
              color: "#FFFFFF",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Hard Reload
          </button>
          <button
            type="button"
            onClick={() => reset()}
            style={{
              height: 40,
              padding: "0 16px",
              borderRadius: 8,
              border: "1px solid #D6D6D6",
              background: "#FFFFFF",
              color: "#111113",
              fontSize: 14,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Retry
          </button>
        </div>
      </div>
    </div>
  );
}
