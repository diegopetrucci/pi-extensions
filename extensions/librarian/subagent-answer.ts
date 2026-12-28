// Generated copy of shared/subagent-answer/subagent-answer.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import { classifyAssistantStop } from "./subagent-completion.ts";
import { latestAssistant, joinAssistantText } from "./assistant-message.ts";
export type AssistantLikeMessage = {
  role?: string;
  content?: unknown;
  stopReason?: unknown;
  errorMessage?: unknown;
  usage?: unknown;
};

function assistantText(content: unknown) {
  return joinAssistantText(content, "").trim();
}

// A terminating tool result can follow the last assistant message. Never fall
// back to an earlier answer when that last turn was incomplete.
export function readFinalAssistant(messages: unknown[], readText = assistantText) {
  const message = latestAssistant(messages, (item) => item) as AssistantLikeMessage | undefined;
  if (message) {
    const stop = classifyAssistantStop(message.stopReason);
    const errorMessage =
      typeof message.errorMessage === "string" ? message.errorMessage.trim() : "";
    const text = readText(message.content);
    const turn = { message, stopReason: stop.stopReason, errorMessage };
    if (stop.kind === "incomplete") {
      if (!text && stop.stopReason === "toolUse") return turn;
      return { ...turn, incomplete: stop.reason };
    }
    if (stop.kind === "failed" || !text) return turn;
    return { ...turn, answer: text };
  }
  return undefined;
}

export type AssistantOutcome =
  | { ok: true; answer: string; stopReason?: string }
  | { ok: false; reason: string; stopReason?: string; errorMessage?: string };

export function createFinalAssistantInspector(name: string) {
  return (messages: unknown[]): AssistantOutcome => {
    const turn = readFinalAssistant(messages);
    if (!turn) return { ok: false, reason: `${name} subagent produced no assistant message` };
    const { stopReason, errorMessage } = turn;
    if ("answer" in turn)
      return { ok: true, answer: turn.answer, stopReason: stopReason || undefined };
    if ("incomplete" in turn)
      return { ok: false, reason: `${name} subagent ${turn.incomplete}`, stopReason };
    if (stopReason === "error")
      return {
        ok: false,
        reason: `${name} subagent error: ${errorMessage || "provider/model error"}`,
        stopReason,
        errorMessage,
      };
    if (stopReason === "aborted")
      return {
        ok: false,
        reason: `${name} subagent aborted before producing a usable answer`,
        stopReason,
      };
    return {
      ok: false,
      reason: `${name} subagent produced no final assistant text${stopReason ? ` (stopReason: ${stopReason})` : ""}`,
      stopReason: stopReason || undefined,
      errorMessage: errorMessage || undefined,
    };
  };
}
