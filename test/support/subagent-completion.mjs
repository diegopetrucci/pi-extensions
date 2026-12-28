import assert from "node:assert/strict";
import test from "node:test";

export function testAssistantCompletion(role, run) {
  for (const { stopReason, error, errorMessage } of [
    { stopReason: " length ", error: /output token limit/i },
    { stopReason: " toolUse ", error: /tool call.*final answer/i },
    { stopReason: " error ", error: /model unavailable/i, errorMessage: "model unavailable" },
    { stopReason: " aborted ", error: /abort/i },
    { stopReason: "pending", error: /not finished/i },
    { stopReason: "deferred", error: /not finished/i },
    { stopReason: "stop" },
    { stopReason: undefined },
  ]) {
    test(`${role} checks the final reply with stop reason ${JSON.stringify(stopReason)}`, async () => {
      const result = await run({
        role: "assistant",
        content: [{ type: "text", text: "final text" }],
        ...(stopReason && { stopReason }),
        ...(errorMessage && { errorMessage }),
      });
      assert.equal(result.ok, !error);
      if (error) {
        assert.match(result.reason, error);
        assert.doesNotMatch(result.reason, /final text/);
      } else {
        assert.equal(result.answer, "final text");
      }
    });
  }
}
