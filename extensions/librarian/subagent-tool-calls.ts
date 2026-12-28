// Generated copy of shared/subagent-tool-calls/subagent-tool-calls.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import { formatDuration } from "./duration.ts";
import { filePathArgument, formatReadLineRange } from "./read-range.ts";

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
  const duration = formatDuration((details.endedAt ?? Date.now()) - details.startedAt, "compact");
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

export function shorten(text: string, max: number): string {
  const oneLine = text.replace(/\s+/g, " ").trim();
  if (oneLine.length <= max) return oneLine;
  return `${oneLine.slice(0, Math.max(1, max - 1))}…`;
}

interface PreviewOptions {
  clip?: (text: string, limit: number) => string;
  patternLimit?: number;
  commandLimit?: number;
  coerce?: boolean;
}

/** Common native tools. Roles handle any additional tools before delegating here. */
export function describeToolCall(call: ToolCall, options: PreviewOptions = {}): string {
  const args =
    call.args && typeof call.args === "object" ? (call.args as Record<string, unknown>) : {};
  const text = (value: unknown, fallback = "") =>
    options.coerce ? String(value ?? fallback) : typeof value === "string" ? value : fallback;
  const clip = options.clip ?? ((value: string, limit: number) => value.slice(0, limit));
  switch (call.name) {
    case "read":
      return `read ${filePathArgument(args) ?? ""}${formatReadLineRange(args)}`.trim();
    case "grep":
    case "find":
      return `${call.name} ${clip(text(args.pattern), options.patternLimit ?? 50)} ${text(args.path, ".")}`.trim();
    case "ls":
      return `ls ${text(args.path, ".")}`.trim();
    case "bash":
      return `bash ${clip(text(args.command), options.commandLimit ?? 120)}`.trim();
    default:
      return call.name;
  }
}
