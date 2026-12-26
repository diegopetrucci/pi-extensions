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
