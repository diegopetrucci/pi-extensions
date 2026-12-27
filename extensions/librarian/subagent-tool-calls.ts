// Generated copy of shared/subagent-tool-calls/subagent-tool-calls.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
type ToolHistory<T> = {
  toolCalls: T[];
  // Older session details may contain only the retained list.
  toolCallCount?: number;
};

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
  details: ToolHistory<T> & {
    startedAt: number;
    endedAt?: number;
    modelRef?: string;
    effectiveThinkingLevel?: string;
    thinkingLevelNote?: string;
    turns: number;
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
