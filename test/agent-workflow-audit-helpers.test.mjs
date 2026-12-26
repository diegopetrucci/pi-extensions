import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "..");

async function loadAuditTestUtils() {
  const moduleUrl = pathToFileURL(
    path.join(repoRoot, "extensions/agent-workflow-audit/index.ts"),
  ).href;
  const extensionModule = await import(moduleUrl);
  return extensionModule.__test__;
}

test("agent-workflow-audit builds execution and plan-only prompts with git-status run boundaries", async () => {
  const { appendRunBoundary, buildSystemPrompt, buildUserPrompt } = await loadAuditTestUtils();

  const planOnlyPrompt = buildSystemPrompt({
    cwd: "/repo",
    maxTurns: 4,
    maxRunSeconds: 90,
    planOnly: true,
  });
  assert.match(planOnlyPrompt, /Plan-only mode is active/);
  assert.doesNotMatch(planOnlyPrompt, /Execution mode is active/);

  const executePrompt = buildSystemPrompt({
    cwd: "/repo",
    maxTurns: 4,
    maxRunSeconds: 90,
    planOnly: false,
  });
  assert.match(executePrompt, /Execution mode is active/);
  assert.match(
    executePrompt,
    /runtime guard blocks deploy\/publish\/VCS-mutating\/destructive commands/,
  );
  assert.doesNotMatch(executePrompt, /The Last Harness/);

  const executeUserPrompt = buildUserPrompt({
    cwd: "/repo",
    focus: "release instructions",
    initialGitStatus: "## main\n M README.md",
    planOnly: false,
  });
  assert.match(executeUserPrompt, /Local checkout: \/repo/);
  assert.match(executeUserPrompt, /Mode: execute safe documented\/inferred workflow commands/);
  assert.match(executeUserPrompt, /Focus notes: release instructions/);
  assert.match(executeUserPrompt, /## main\n M README\.md/);

  const planOnlyUserPrompt = buildUserPrompt({ cwd: "/repo", planOnly: true });
  assert.match(planOnlyUserPrompt, /Mode: plan-only \(do not execute project commands\)/);
  assert.match(planOnlyUserPrompt, /Focus notes: \(none\)/);
  assert.match(planOnlyUserPrompt, /\(not a git repo or status unavailable\)/);

  const report = appendRunBoundary("## Summary\nAudit complete.", {
    status: "done",
    mode: "execute",
    cwd: "/repo",
    turns: 2,
    toolCalls: [{ id: "1", name: "read", args: { path: "README.md" }, startedAt: 0 }],
    startedAt: 0,
    endedAt: 1200,
    initialGitStatus: "## main\n M README.md",
    finalGitStatus: "## main\n M README.md\n?? coverage/",
  });
  assert.match(report, /## Audit run boundary/);
  assert.match(report, /Child run: 2 turn\(s\), 1 tool call\(s\), 1\.2s\./);
  assert.match(
    report,
    /Git status check: changed \(1 dirty item\(s\) before, 2 dirty item\(s\) after\)\./,
  );
});

test("agent-workflow-audit compares Git status only when both probes succeeded", async () => {
  const { appendRunBoundary } = await loadAuditTestUtils();
  const report = (initialGitStatus, finalGitStatus) =>
    appendRunBoundary("Report", {
      turns: 1,
      toolCalls: [],
      startedAt: 0,
      initialGitStatus,
      finalGitStatus,
    });

  for (const boundary of [
    report("## main\n M README.md", undefined),
    report(undefined, "## main"),
  ]) {
    assert.match(boundary, /Git status check: incomplete/);
    assert.doesNotMatch(boundary, /changed|dirty item/);
  }
  assert.doesNotMatch(report(undefined, undefined), /Git status check/);
  assert.match(report("## main", "## main"), /Git status check: unchanged \(0 dirty item/);
});

test("agent-workflow-audit classifies timeout cleanup separately from caller cancellation", async () => {
  const { classifyRunFailure, createAuditAbortController } = await loadAuditTestUtils();
  let childAborts = 0;
  let callerNotifications = 0;
  const controller = createAuditAbortController(
    () => {
      childAborts += 1;
    },
    () => {
      callerNotifications += 1;
    },
  );

  controller.abortForCleanup();
  assert.equal(childAborts, 1);
  assert.equal(callerNotifications, 0);
  assert.equal(controller.callerAborted, false);
  assert.deepEqual(
    classifyRunFailure(
      new Error("/agent-workflow-audit timed out after 720 seconds."),
      controller.callerAborted,
    ),
    {
      status: "error",
      message: "/agent-workflow-audit timed out after 720 seconds.",
      error: "/agent-workflow-audit timed out after 720 seconds.",
    },
  );

  const abortError = Object.assign(new Error("The operation was aborted"), { name: "AbortError" });
  assert.deepEqual(classifyRunFailure(abortError, false), {
    status: "error",
    message: "The operation was aborted",
    error: "The operation was aborted",
  });

  controller.abortFromCaller();
  assert.equal(childAborts, 2);
  assert.equal(callerNotifications, 1);
  assert.equal(controller.callerAborted, true);
  assert.deepEqual(classifyRunFailure(abortError, controller.callerAborted), {
    status: "aborted",
    message: "Aborted",
    error: undefined,
  });
});

test("agent-workflow-audit rejects provider errors, tool-only final turns, and missing final reports", async () => {
  const { inspectFinalAssistant } = await loadAuditTestUtils();

  assert.deepEqual(
    inspectFinalAssistant([
      { role: "assistant", stopReason: "stop", content: [{ type: "text", text: "stale" }] },
      { role: "assistant", stopReason: "toolUse", content: [{ type: "toolCall", name: "read" }] },
    ]),
    {
      ok: false,
      reason:
        "Agent Workflow Audit subagent produced no final assistant text (stopReason: toolUse)",
      stopReason: "toolUse",
    },
  );

  assert.deepEqual(
    inspectFinalAssistant([
      {
        role: "assistant",
        stopReason: "error",
        errorMessage: "provider unavailable",
        content: [{ type: "text", text: "partial report" }],
      },
    ]),
    {
      ok: false,
      reason: "Agent Workflow Audit subagent error: provider unavailable",
      stopReason: "error",
      errorMessage: "provider unavailable",
    },
  );

  assert.deepEqual(
    inspectFinalAssistant([
      {
        role: "assistant",
        stopReason: "stop",
        content: [{ type: "text", text: "final report" }],
      },
    ]),
    { ok: true, answer: "final report", stopReason: "stop" },
  );
});

test("agent-workflow-audit formats tool calls and collapses reports at the line limit", async () => {
  const { formatToolCall, renderCollapsedReport } = await loadAuditTestUtils();

  assert.equal(
    formatToolCall({ name: "read", args: { path: "README.md", offset: 4, limit: 2 } }),
    "read README.md:4-5",
  );
  assert.equal(formatToolCall({ name: "ls", args: {} }), "ls .");
  assert.match(
    formatToolCall({ name: "grep", args: { pattern: "x".repeat(100), path: "src" } }),
    /^grep x+… src$/,
  );
  assert.match(
    formatToolCall({ name: "bash", args: { command: `git diff --stat ${"x".repeat(200)}` } }),
    /^bash git diff --stat x+…$/,
  );
  assert.equal(formatToolCall({ name: "custom-tool", args: { anything: true } }), "custom-tool");

  assert.equal(renderCollapsedReport("line 1\nline 2", 2), "line 1\nline 2");
  assert.equal(
    renderCollapsedReport("  line 1\nline 2\nline 3  ", 2),
    "line 1\nline 2\n… (1 more lines; expand to view)",
  );
});
