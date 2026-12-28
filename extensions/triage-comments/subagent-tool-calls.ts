// Generated copy of shared/subagent-tool-calls/subagent-tool-calls.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
type ToolHistory<T> = {
  toolCalls: T[];
  // Older session details may contain only the retained list.
  toolCallCount?: number;
};

export type ToolCall = { name: string; args: unknown };
export type TrackedToolCall = ToolCall & { id: string; isError?: boolean };
export type TimedToolCall = TrackedToolCall & { startedAt: number; endedAt?: number };

type RunTiming = { startedAt: number; endedAt?: number; turns: number };
type RunHistory<T> = ToolHistory<T> & RunTiming;

// New runs always count every call, even when only recent calls are retained.
export interface RunDetails<Call = ToolCall> extends Required<ToolHistory<Call>>, RunTiming {
  status: "running" | "done" | "error" | "aborted";
}

export interface CheckoutRunDetails<Call = ToolCall> extends RunDetails<Call> {
  cwd: string;
  error?: string;
}

export function totalToolCalls(details: ToolHistory<unknown>): number {
  return details.toolCallCount ?? details.toolCalls.length;
}

/** Count every execution start while keeping only the latest calls for display. */
export function recordToolCall<T>(details: ToolHistory<T>, call: T, limit = 80): void {
  details.toolCallCount = totalToolCalls(details) + 1;
  details.toolCalls.push(call);
  if (details.toolCalls.length > limit) {
    details.toolCalls.splice(0, details.toolCalls.length - limit);
  }
}

export function formatToolHistory<T>(details: ToolHistory<T>, format: (call: T) => string): string {
  const calls = details.toolCalls;
  const label = totalToolCalls(details) > calls.length ? "recent tools" : "tools";
  return `${label} ${calls.length ? calls.map(format).join("; ") : "none"}`;
}

function formatDuration(ms: number): string {
  if (ms < 1000) return `${ms}ms`;
  const seconds = Math.round(ms / 100) / 10;
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.floor(seconds / 60);
  const remainingSeconds = Math.round((seconds % 60) * 10) / 10;
  return `${minutes}m ${remainingSeconds}s`;
}
export function formatRunSummary<T>(
  details: RunHistory<T> & {
    modelRef?: string;
    effectiveThinkingLevel?: string;
    thinkingLevelNote?: string;
    cwd: string;
  },
  formatToolCall: (call: T) => string,
): string {
  const toolSummary = formatToolHistory(details, formatToolCall);
  const duration = formatDuration((details.endedAt ?? Date.now()) - details.startedAt);
  const modelSummary = details.modelRef ? `model ${details.modelRef}` : "model unknown";
  const thinkingSummary = details.effectiveThinkingLevel
    ? `thinking ${details.effectiveThinkingLevel}${details.thinkingLevelNote ? ` (${details.thinkingLevelNote})` : ""}`
    : "thinking unknown";
  return `\n\n---\nRun details: ${modelSummary}; ${thinkingSummary}; ${details.turns} turn(s); ${totalToolCalls(details)} tool call(s); duration ${duration}; cwd ${details.cwd}; ${toolSummary}.`;
}

/** IDs may be reused across turns and fallback sessions. */
export function finishToolCall(
  details: ToolHistory<TrackedToolCall>,
  id: string,
  isError: boolean,
): void {
  for (let i = details.toolCalls.length - 1; i >= 0; i--) {
    const call = details.toolCalls[i];
    if (call.id !== id || call.isError !== undefined) continue;
    call.isError = isError;
    if ("startedAt" in call) (call as TimedToolCall).endedAt = Date.now();
    return;
  }
}
