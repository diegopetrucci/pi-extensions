import assert from "node:assert/strict";
import test from "node:test";

const roles = [
  "agent-workflow-audit",
  "code-reviewer",
  "developer",
  "diff-summarizer",
  "librarian",
  "repo-scout",
  "test-runner",
  "triage-comments",
  "web-scout",
];

function assistant(text, stopReason) {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
    ...(stopReason ? { stopReason } : {}),
  };
}

for (const role of roles) {
  const { inspectFinalAssistant } = (await import(`../extensions/${role}/index.ts`)).__test__;

  test(`${role} rejects a report cut off by the output token limit`, () => {
    const result = inspectFinalAssistant([
      assistant("previous answer", "stop"),
      assistant("Tests passed so far. The remaining", "length"),
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.stopReason, "length");
    assert.match(result.reason, /output token limit/i);
  });

  test(`${role} rejects a tool preamble when no final answer follows`, () => {
    const request = assistant("I will check.", "toolUse");
    request.content.push({ type: "toolCall", id: "read-1", name: "read" });
    const result = inspectFinalAssistant([
      request,
      { role: "toolResult", toolCallId: "read-1", isError: true, content: [] },
    ]);
    assert.equal(result.ok, false);
    assert.equal(result.stopReason, "toolUse");
    assert.match(result.reason, /tool call.*final answer/i);
  });

  test(`${role} accepts a later completed answer and older messages without a stop reason`, () => {
    for (const stopReason of ["stop", undefined]) {
      const result = inspectFinalAssistant([
        assistant("intermediate", "toolUse"),
        assistant("complete", stopReason),
      ]);
      assert.equal(result.ok, true);
      assert.equal(result.answer, "complete");
    }
  });

  test(`${role} preserves provider diagnostics and rejects partial text on abort`, () => {
    const failure = inspectFinalAssistant([
      { ...assistant("partial", " error "), errorMessage: " 404 model unavailable " },
    ]);
    assert.equal(failure.ok, false);
    assert.equal(failure.stopReason, "error");
    assert.equal(failure.errorMessage, "404 model unavailable");
    assert.match(failure.reason, /404 model unavailable/);

    const aborted = inspectFinalAssistant([assistant("partial", "aborted")]);
    assert.equal(aborted.ok, false);
    assert.equal(aborted.stopReason, "aborted");
  });
}

test("Agent Workflow Audit checks plain-text reports as well as content blocks", async () => {
  const { inspectFinalAssistant } = (await import("../extensions/agent-workflow-audit/index.ts"))
    .__test__;
  const report = { role: "assistant", content: "plain text" };
  assert.equal(inspectFinalAssistant([report]).answer, report.content);
  assert.equal(inspectFinalAssistant([{ ...report, stopReason: "length" }]).ok, false);
});
