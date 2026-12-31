import test from "node:test";
import assert from "node:assert/strict";
import { testInspectionRuntime } from "./support/inspection-runtime.mjs";
import { extensionRuntimeLoader } from "./support/transpile-extension.mjs";

const loadRuntime = extensionRuntimeLoader("diff-summarizer");

testInspectionRuntime(loadRuntime, {
  tool: "diff_summarizer",
  getGuard: (utils) => utils.createDiffSummarizerRuntimeGuardExtension,
  report: "- Diff source: x",
  emptyOutput: /no summary was produced/,
});

test("registers the diff_summarizer tool with the expected params", async () => {
  const mod = await loadRuntime();
  const tools = [];
  mod.default({
    on() {},
    registerTool: (tool) => tools.push(tool),
  });
  assert.equal(tools.length, 1);
  assert.equal(tools[0].name, "diff_summarizer");
  assert.deepEqual(Object.keys(tools[0].parameters.properties), ["diff", "requirements", "cwd"]);
  assert.equal(tools[0].parameters.required, undefined);
});

test("system prompt carries TLH diff collection and output format without supervisor wording", async () => {
  const mod = await loadRuntime();
  const { buildSystemPrompt, buildUserPrompt } = mod.__test__;
  const prompt = buildSystemPrompt({
    cwd: "/repo",
    maxTurns: 8,
    maxRunSeconds: 480,
  });
  for (const needle of [
    "git diff --no-color",
    "git diff --cached --no-color",
    "git status --short --untracked-files=all",
    "untracked",
    "low confidence",
    "Risky areas touched",
    "Appears satisfied",
    "Appears violated",
    "Unclear from diff",
    "Report blockers in your final result",
    "Do not modify files, install dependencies, or use the network except through read-only gh.",
  ]) {
    assert.ok(prompt.includes(needle), `prompt should include ${needle}`);
  }
  for (const banned of [/contact_supervisor/, /\barchitect\b/, /tk show/, /supervisor/]) {
    assert.ok(!banned.test(prompt.toLowerCase()), `prompt should not match ${banned}`);
  }
  const user = buildUserPrompt({ diff: "DIFF-BODY", requirements: "REQ-1" }, "/repo");
  assert.match(user, /DIFF-BODY/);
  assert.match(user, /REQ-1/);
  assert.match(buildUserPrompt({}, "/repo"), /collect the local diff/);
});
