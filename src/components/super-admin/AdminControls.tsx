"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "react-toastify";
import type { SuperAdminErrorKind } from "@/lib/super-admin-api";

export const notify = {
  success: (msg: string) => toast.success(msg),
  error: (msg: string) => toast.error(msg),
  warn: (msg: string) => toast.warning(msg),
  info: (msg: string) => toast.info(msg),
};

export interface SelectOption {
  value: string;
  label: string;
  hint?: string;
}

export function CustomSelect({
  id,
  label,
  value,
  options,
  onChange,
  placeholder = "Select option",
}: {
  id?: string;
  label?: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function onDocClick(e: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, []);

  const current = options.find((o) => o.value === value);

  return (
    <div ref={containerRef} style={{ position: "relative", minWidth: 160 }}>
      {label ? (
        <label htmlFor={id} style={{ display: "block", fontSize: 12, fontWeight: 600, color: "#475569", marginBottom: 4 }}>
          {label}
        </label>
      ) : null}
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        style={{
          width: "100%",
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: 8,
          padding: "8px 12px",
          borderRadius: 8,
          border: "1px solid #CBD5E1",
          background: "#FFFFFF",
          color: "#0F172A",
          fontSize: 13,
          fontWeight: 500,
          cursor: "pointer",
          textAlign: "left",
        }}
      >
        <span>{current ? current.label : placeholder}</span>
        <span aria-hidden="true" style={{ fontSize: 11, color: "#64748B" }}>
          {open ? "▲" : "▼"}
        </span>
      </button>
      {open ? (
        <ul
          role="listbox"
          style={{
            position: "absolute",
            top: "100%",
            left: 0,
            right: 0,
            marginTop: 4,
            padding: 4,
            listStyle: "none",
            background: "#FFFFFF",
            border: "1px solid #CBD5E1",
            borderRadius: 8,
            boxShadow: "0 10px 25px rgba(15, 23, 42, 0.12)",
            zIndex: 40,
            maxHeight: 240,
            overflowY: "auto",
          }}
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <li
                key={opt.value}
                role="option"
                aria-selected={selected}
                tabIndex={0}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onChange(opt.value);
                    setOpen(false);
                  } else if (e.key === "Escape") {
                    setOpen(false);
                  }
                }}
                style={{
                  padding: "8px 10px",
                  borderRadius: 6,
                  fontSize: 13,
                  cursor: "pointer",
                  background: selected ? "#FDF2F4" : "transparent",
                  color: selected ? "#721C2A" : "#0F172A",
                  fontWeight: selected ? 600 : 400,
                }}
              >
                <div>{opt.label}</div>
                {opt.hint ? <div style={{ fontSize: 11, color: "#64748B" }}>{opt.hint}</div> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  destructive = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="sa-confirm-title"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.55)",
        display: "grid",
        placeItems: "center",
        padding: 16,
        zIndex: 100,
      }}
    >
      <div
        style={{
          width: "100%",
          maxWidth: 440,
          background: "#FFFFFF",
          borderRadius: 12,
          padding: 24,
          boxShadow: "0 20px 50px rgba(0, 0, 0, 0.25)",
          border: "1px solid #E2E8F0",
        }}
      >
        <h2 id="sa-confirm-title" style={{ margin: "0 0 8px", fontSize: 18, fontWeight: 700, color: "#0F172A" }}>
          {title}
        </h2>
        <p style={{ margin: "0 0 20px", fontSize: 14, color: "#475569", lineHeight: 1.5 }}>{message}</p>
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 10 }}>
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "1px solid #CBD5E1",
              background: "#FFFFFF",
              color: "#334155",
              fontSize: 13,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={onConfirm}
            style={{
              padding: "8px 14px",
              borderRadius: 8,
              border: "none",
              background: destructive ? "#B91C1C" : "#721C2A",
              color: "#FFFFFF",
              fontSize: 13,
              fontWeight: 600,
              cursor: busy ? "not-allowed" : "pointer",
            }}
          >
            {busy ? "Processing..." : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

export interface SectionErrorState {
  kind: SuperAdminErrorKind;
  message: string;
}

export function SectionErrorBanner({
  error,
  onRetry,
  title,
}: {
  error: SectionErrorState;
  onRetry?: () => void;
  title?: string;
}) {
  const isAuth = error.kind === "auth_expired";
  return (
    <div
      role="alert"
      style={{
        padding: "12px 14px",
        borderRadius: 10,
        background: isAuth ? "#FFFBEB" : "#FEF2F2",
        border: `1px solid ${isAuth ? "#FDE68A" : "#FECACA"}`,
        color: isAuth ? "#92400E" : "#991B1B",
        display: "flex",
        justifyContent: "space-between",
        alignItems: "center",
        gap: 12,
        flexWrap: "wrap",
        marginBottom: 14,
        fontSize: 13,
      }}
    >
      <div>
        {title ? <strong style={{ marginRight: 6 }}>{title}:</strong> : null}
        <span>{error.message}</span>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        {isAuth ? (
          <Link
            href="/super-admin/login"
            style={{
              padding: "6px 12px",
              borderRadius: 6,
              background: "#721C2A",
              color: "#FFFFFF",
              fontSize: 12,
              fontWeight: 600,
              textDecoration: "none",
            }}
          >
            Sign In
          </Link>
        ) : null}
        {onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            style={{
              padding: "6px 12px",
              borderRadius: 6,
              border: "1px solid #D6D6D6",
              background: "#FFFFFF",
              color: "#111113",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            Retry
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function SectionLoadingBanner({ label = "Loading..." }: { label?: string }) {
  return (
    <div
      aria-busy="true"
      style={{
        padding: "14px 16px",
        borderRadius: 10,
        background: "#FFFFFF",
        border: "1px solid #E2E8F0",
        color: "#64748B",
        fontSize: 13,
        marginBottom: 14,
      }}
    >
      {label}
    </div>
  );
}
