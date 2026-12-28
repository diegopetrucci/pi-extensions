import test from "node:test";
import assert from "node:assert/strict";
import { testInspectionRuntime } from "./support/inspection-runtime.mjs";
import { extensionRuntimeLoader } from "./support/transpile-extension.mjs";

const loadRuntime = extensionRuntimeLoader("repo-scout");

testInspectionRuntime(loadRuntime, {
  tool: "repo_scout",
  getGuard: (utils) => utils.createRepoScoutRuntimeGuardExtension,
  report: "# Repository scout report",
  emptyOutput: /No report was produced/,
});

test("registers the repo_scout tool with the expected params", async () => {
  const mod = await loadRuntime();
  const tools = [];
  mod.default({
    on() {},
    registerTool: (tool) => tools.push(tool),
  });
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "repo_scout");
  assert.deepEqual(Object.keys(tools[0].parameters.properties), ["task", "cwd"]);
  assert.equal(tools[0].parameters.required, undefined);
});

test("system prompt carries TLH scan process and report format without supervisor wording", async () => {
  const mod = await loadRuntime();
  const { buildSystemPrompt, buildUserPrompt } = mod.__test__;
  const prompt = buildSystemPrompt({
    cwd: "/repo",
    maxTurns: 8,
    maxRunSeconds: 480,
  });
  for (const needle of [
    "git rev-parse --show-toplevel",
    "# Repository scout report",
    "## Detected stack",
    "## Conventions",
    "## Commands",
    "## Project hotspots",
    "## Do and don't patterns",
    "## Open questions",
    "Report blockers in your final result",
    "Do not modify files, install dependencies, or use the network except through read-only gh.",
  ]) {
    assert.ok(prompt.includes(needle), `prompt should include ${needle}`);
  }
  for (const banned of [/contact_supervisor/, /\barchitect\b/, /tk show/, /supervisor/]) {
    assert.ok(!banned.test(prompt.toLowerCase()), `prompt should not match ${banned}`);
  }
  assert.match(buildUserPrompt({ task: "FOCUS-1" }, "/repo"), /FOCUS-1/);
  assert.match(buildUserPrompt({}, "/repo"), /general repository orientation/);
});

test("the run summary counts all 81 tool starts and lists only the most recent 80", async () => {
  const { recordToolCall } = await import("../extensions/repo-scout/subagent-tool-calls.ts");
  const { appendRunDetails } = (await loadRuntime()).__test__;
  const details = {
    status: "done",
    cwd: "/repo",
    turns: 2,
    toolCallCount: 0,
    toolCalls: [],
    startedAt: 0,
    endedAt: 1500,
    modelRef: "p/m",
    effectiveThinkingLevel: "medium",
  };
  for (let i = 0; i < 81; i++) {
    recordToolCall(details, { name: "read", args: { path: "file-" + i } });
  }
  assert.equal(details.toolCallCount, 81);
  assert.equal(details.toolCalls.length, 80);
  const summary = appendRunDetails("ok", details);
  assert.match(summary, /81 tool call/);
  assert.match(summary, /recent tools/);
  assert.doesNotMatch(summary, /file-0/);
  assert.match(summary, /file-80/);
});
