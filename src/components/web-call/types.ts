export type CallPhase =
  | "idle"
  | "connecting"
  | "waiting"
  | "listening"
  | "speaking"
  | "muted"
  | "ended";

export interface TranscriptEntry {
  role: string;
  text: string;
  at?: string;
}

export interface AudioLevelState {
  source: "idle" | "guest" | "agent";
  level: number;
  guestLevel: number;
  agentLevel: number;
  bars: number[];
}

export interface WebCallController {
  sessionId?: string;
  setMuted: (muted: boolean) => boolean;
  isMuted: () => boolean;
  setSpeakerMuted?: (muted: boolean) => boolean;
  isSpeakerMuted?: () => boolean;
  supportsSpeakerToggle?: () => boolean;
  end: () => void;
}

export interface VirtualPhoneProps {
  eventId: string | null;
  guestId?: string | null;
  guestName?: string | null;
  agentName?: string | null;
  agentGender?: "male" | "female" | string | null;
  agentImageUrl?: string | null;
  voiceLabel?: string | null;
  disabled?: boolean;
  disabledReason?: string | null;
  onDiagnosticsChange?: (diag: Record<string, unknown> | null) => void;
}

export const IDLE_AUDIO_LEVEL: AudioLevelState = {
  source: "idle",
  level: 0,
  guestLevel: 0,
  agentLevel: 0,
  bars: Array.from({ length: 16 }, () => 0),
};

export function mapStatusToPhase(status: string, active: boolean, muted: boolean): CallPhase {
  const s = status.toLowerCase();
  if (s.startsWith("ended") || s === "call ended") return "ended";
  if (!active) return "idle";
  if (
    s.includes("requesting") ||
    s.includes("initializing") ||
    s.includes("connecting")
  ) {
    return "connecting";
  }
  if (s.includes("agent speaking")) return "speaking";
  if (muted || s === "muted") return "muted";
  if (s.includes("waiting for you")) return "waiting";
  if (s.includes("listening") || s.includes("connected")) return "listening";
  return "listening";
}

export function formatCallDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}
