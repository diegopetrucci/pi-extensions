import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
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

function createGuardHandlers(factory) {
  const handlers = new Map();
  factory({
    on(eventName, handler) {
      handlers.set(eventName, handler);
    },
  });
  return handlers;
}

test("agent-workflow-audit parses flags, aliases, and focus text", async () => {
  const { parseArgs } = await loadAuditTestUtils();

  assert.deepEqual(parseArgs(" --yes --plan-only investigate flaky tests "), {
    help: false,
    yes: true,
    planOnly: true,
    focus: "investigate flaky tests",
  });
  assert.deepEqual(parseArgs("--dry-run docs only"), {
    help: false,
    yes: false,
    planOnly: true,
    focus: "docs only",
  });
  assert.deepEqual(parseArgs("help"), {
    help: true,
    yes: false,
    planOnly: false,
  });
  assert.deepEqual(parseArgs("--plan-only check help output"), {
    help: false,
    yes: false,
    planOnly: true,
    focus: "check help output",
  });
  assert.equal(parseArgs("help text").focus, "help text");
  assert.equal(parseArgs("--plan-only help").focus, "help");
  assert.equal(parseArgs("check --help").help, true);
  assert.equal(parseArgs("-h check").help, true);
  assert.match(parseArgs("--bogus").error, /Unknown \/agent-workflow-audit option: --bogus/);
});

test("agent-workflow-audit bash guard keeps execution to documented read-only or safe local commands", async () => {
  const { getBlockedBashReason } = await loadAuditTestUtils();

  for (const command of [
    "git status --short --branch",
    "git status && npm test",
    "gh pr view 12",
    "gh api -i repos/o/r",
    "gh --jq .name api repos/o/r",
    "npm test",
    "cargo check",
  ]) {
    assert.equal(getBlockedBashReason(command, { planOnly: false }), undefined, command);
  }

  const blockedCases = [
    ["&&", /non-empty command segments/],
    ["&& git status", /non-empty command segments/],
    ["git status &&", /non-empty command segments/],
    ["git status &&  && npm test", /non-empty command segments/],
    ["git checkout main", /blocks git checkout/],
    ["gh pr review 12", /blocks gh pr review/],
    ["gh api -iXDELETE repos/o/r", /grouped gh api flags/],
    ["gh api -iX DELETE repos/o/r", /grouped gh api flags/],
    ["gh api -if a=b repos/o/r", /grouped gh api flags/],
    ["gh api -iF a=b repos/o/r", /grouped gh api flags/],
    ["gh -XDELETE api repos/o/r", /mutating methods are blocked/],
    ["gh -t search api -XDELETE repos/o/r", /mutating methods are blocked/],
    ["npm publish", /blocks package registry\/account\/config mutation commands/],
    ['python -c "print(1)"', /blocks path-changing flags/],
    ["cd src", /blocks shell cd/],
    ["cat package.json", /blocks direct cat commands/],
    [
      "git diff | cat",
      /blocks shell substitution, redirection, pipes, semicolons, and multi-line commands/,
    ],
  ];

  for (const [command, pattern] of blockedCases) {
    assert.match(getBlockedBashReason(command, { planOnly: false }), pattern, command);
  }

  assert.match(
    getBlockedBashReason("git status", { planOnly: true }),
    /Plan-only Agent Workflow Audit mode blocks bash\/project command execution/,
  );
});

test("agent-workflow-audit runtime guard blocks unsafe calls, normalizes bash timeout, and appends turn budget", async (t) => {
  const { createAuditRuntimeGuardExtension } = await loadAuditTestUtils();
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "audit-runtime-"));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
  });

  const handlers = createGuardHandlers(
    createAuditRuntimeGuardExtension({ cwd: root, maxTurns: 2, planOnly: false }),
  );
  const turnStart = handlers.get("turn_start");
  const toolCall = handlers.get("tool_call");
  const toolResult = handlers.get("tool_result");

  assert.equal(typeof turnStart, "function");
  assert.equal(typeof toolCall, "function");
  assert.equal(typeof toolResult, "function");

  assert.deepEqual(await toolCall({ toolName: "write", input: { path: "x" } }), {
    block: true,
    reason:
      "agent-workflow-audit exposes only read, grep, find, ls, guarded bash, and MCP tools; write is not allowed.",
  });

  await turnStart({ turnIndex: 0 });
  const bashInput = { command: "git status --short", timeout: 999.7 };
  assert.equal(await toolCall({ toolName: "bash", input: bashInput }), undefined);
  assert.equal(bashInput.timeout, 300);

  assert.deepEqual(await toolResult({ content: [{ type: "text", text: "ok" }] }), {
    content: [
      { type: "text", text: "ok" },
      { type: "text", text: "\n\n[agent-workflow-audit turn budget] turn 1/2" },
    ],
  });

  await turnStart({ turnIndex: 1 });
  assert.deepEqual(await toolCall({ toolName: "read", input: { path: "README.md" } }), {
    block: true,
    reason:
      "Tool use is disabled on final agent-workflow-audit turn 2/2. Answer now with the evidence already gathered.",
  });
});

test("agent-workflow-audit git branch guard uses a strict read-only flag allowlist", async () => {
  const { getBlockedBashReason } = await loadAuditTestUtils();
  for (const command of [
    "git branch -v -dv x",
    "git branch -dv x",
    "git branch --del x",
    "git branch -Mv a b",
    "git branch --mov a b",
  ]) {
    assert.notEqual(getBlockedBashReason(command, { planOnly: false }), undefined, command);
  }
  for (const command of [
    "git branch",
    "git branch -a",
    "git branch -vv",
    "git branch --show-current",
    "git branch --contains HEAD",
    "git branch --list 'feat/*'",
  ]) {
    assert.equal(getBlockedBashReason(command, { planOnly: false }), undefined, command);
  }
});

function assistantEnd(provider, model, usage) {
  return { type: "message_end", message: { role: "assistant", provider, model, usage } };
}

const usageA = {
  input: 10,
  output: 5,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 15,
  cost: { input: 0.01, output: 0.02, cacheRead: 0, cacheWrite: 0, total: 0.03 },
};

test("agent-workflow-audit records child usage per provider/model once via appendUsage", async () => {
  const { createUsageRecorder } = await loadAuditTestUtils();
  const calls = [];
  const pi = { appendUsage: (record) => calls.push(record) };
  const recorder = createUsageRecorder({ provider: "p1", model: "m1" });

  recorder.handleEvent(assistantEnd("p1", "m1", usageA));
  recorder.handleEvent(assistantEnd("p1", "m1", usageA));
  recorder.handleEvent(assistantEnd("p2", "m2", usageA));
  recorder.handleEvent({ type: "message_end", message: { role: "user" } });
  recorder.handleEvent({ type: "compaction_end", result: { usage: usageA } });
  recorder.flush(pi);
  recorder.flush(pi);

  assert.equal(calls.length, 2);
  const first = calls.find((c) => c.provider === "p1");
  assert.equal(first.kind, "subagent");
  assert.equal(first.note, "agent-workflow-audit");
  assert.equal(first.model, "m1");
  assert.equal(first.usage.input, 30);
  assert.equal(first.usage.totalTokens, 45);
  assert.ok(Math.abs(first.usage.cost.total - 0.09) < 1e-9);
  assert.equal(calls.find((c) => c.provider === "p2").usage.input, 10);
});

test("agent-workflow-audit preserves provider billing only for fully billed model totals", async () => {
  const { createUsageRecorder } = await loadAuditTestUtils();
  const recorder = createUsageRecorder({ provider: "p", model: "billed" });
  const billed = { ...usageA, cost: { ...usageA.cost, total: 1.75, totalFromProvider: true } };
  const estimated = { ...usageA, cost: { ...usageA.cost, totalFromProvider: false } };
  recorder.handleEvent(assistantEnd("p", "single", billed));
  recorder.handleEvent(assistantEnd("p", "billed", billed));
  recorder.handleEvent({ type: "compaction_end", result: { usage: billed } });
  recorder.handleEvent(assistantEnd("p", "mixed", billed));
  recorder.handleEvent(assistantEnd("p", "mixed", estimated));
  recorder.handleEvent(assistantEnd("p", "unspecified", usageA));
  recorder.handleEvent(assistantEnd("p", "unspecified", billed));

  const costs = {};
  recorder.flush({ appendUsage: ({ model, usage }) => (costs[model] = usage.cost) });
  assert.equal(costs.single.total, 1.75);
  assert.equal(costs.single.totalFromProvider, true);
  assert.equal(costs.billed.total, 3.5);
  assert.equal(costs.billed.totalFromProvider, true);
  assert.equal("totalFromProvider" in costs.mixed, false);
  assert.equal("totalFromProvider" in costs.unspecified, false);
});

test("agent-workflow-audit records partial usage on failure and skips zero usage", async () => {
  const { createUsageRecorder } = await loadAuditTestUtils();
  const calls = [];
  const pi = { appendUsage: (record) => calls.push(record) };

  const failed = createUsageRecorder();
  failed.handleEvent(assistantEnd("p", "m", usageA));
  failed.flush(pi); // flush runs from the finally block, even after failure/abort
  assert.equal(calls.length, 1);

  const empty = createUsageRecorder();
  empty.handleEvent(
    assistantEnd("p", "m", {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    }),
  );
  empty.flush(pi);
  createUsageRecorder().flush(pi);
  assert.equal(calls.length, 1);
});

test("agent-workflow-audit usage recording is a no-op without pi.appendUsage", async () => {
  const { createUsageRecorder } = await loadAuditTestUtils();
  const recorder = createUsageRecorder();
  recorder.handleEvent(assistantEnd("p", "m", usageA));
  assert.doesNotThrow(() => recorder.flush({}));
  const throwing = createUsageRecorder();
  throwing.handleEvent(assistantEnd("p", "m", usageA));
  assert.doesNotThrow(() =>
    throwing.flush({
      appendUsage() {
        throw new Error("boom");
      },
    }),
  );
});

test("audit and repository readers keep quoted arguments separate from shell control operators", async () => {
  const audit = await loadAuditTestUtils();
  const reader = (await import("../extensions/repo-scout/index.ts")).__test__;
  for (const command of [
    'git log --oneline -- "docs/with space.md"',
    "git diff -- 'two words.txt'",
    "git status | cat",
    "git status ; git status",
  ]) {
    const allow = !/[|;]/.test(command);
    assert.equal(
      audit.getBlockedBashReason(command, { planOnly: false }) === undefined,
      allow,
      command,
    );
    assert.equal(reader.getBlockedBashReason(command) === undefined, allow, command);
  }
});
