// Generated copy of shared/subagent-answer/subagent-completion.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { AgentSession } from "@earendil-works/pi-coding-agent";

type StopReason = Extract<AgentSession["messages"][number], { role: "assistant" }>["stopReason"];

export function classifyAssistantStop(value: unknown) {
  const trimmed = typeof value === "string" ? value.trim() : "";
  const stopReason = trimmed as StopReason;
  switch (stopReason) {
    case "error":
    case "aborted":
      return { kind: "failed", stopReason } as const;
    case "pending":
    case "deferred":
      return {
        kind: "incomplete",
        stopReason,
        reason: "has not finished its answer (" + stopReason + ")",
      } as const;
    case "length":
      return {
        kind: "incomplete",
        stopReason,
        reason: "reached the output token limit before completing its answer",
      } as const;
    case "toolUse":
      return {
        kind: "incomplete",
        stopReason,
        reason: "stopped after a tool call without a final answer",
      } as const;
    case "stop":
      break;
    default:
      // Only missing or unknown reasons from other host versions may fall through.
      stopReason satisfies never;
  }
  return { kind: "finished", stopReason: trimmed } as const;
}
