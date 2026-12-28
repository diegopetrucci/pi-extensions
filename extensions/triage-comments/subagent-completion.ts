// Generated copy of shared/subagent-answer/subagent-completion.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export function classifyAssistantStop(value: unknown) {
  const stopReason = typeof value === "string" ? value.trim() : "";
  if (stopReason === "error" || stopReason === "aborted")
    return { kind: "failed", stopReason } as const;
  if (stopReason === "pending" || stopReason === "deferred")
    return {
      kind: "incomplete",
      stopReason,
      reason: "has not finished its answer (" + stopReason + ")",
    } as const;
  if (stopReason === "length")
    return {
      kind: "incomplete",
      stopReason,
      reason: "reached the output token limit before completing its answer",
    } as const;
  if (stopReason === "toolUse")
    return {
      kind: "incomplete",
      stopReason,
      reason: "stopped after a tool call without a final answer",
    } as const;
  return { kind: "finished", stopReason } as const;
}
