import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { createExtensionHarness } from "../extension-test-helpers.mjs";

async function setupGuard(t, createGuard, maxTurns) {
  const cwd = await mkdtemp(path.join(os.tmpdir(), "inspection-guard-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  const { pi, handlers } = createExtensionHarness();
  createGuard({ cwd, maxTurns })(pi);
  const call = (toolName, input = {}) => handlers.get("tool_call")({ toolName, input });
  return { cwd, handlers, call };
}

// Check both the command classifier and the installed tool handler for every role.
export async function checkBranchGuard(t, { getBlockedBashReason }, createGuard) {
  const { call } = await setupGuard(t, createGuard, 10);
  for (const command of [
    "git branch -v -dv x",
    "git branch -dv x",
    "git branch --del x",
    "git branch -Mv a b",
    "git branch --mov a b",
  ]) {
    assert.notEqual(getBlockedBashReason(command), undefined, command);
    assert.equal((await call("bash", { command }))?.block, true, command);
  }
  for (const command of [
    "git branch",
    "git branch -a",
    "git branch -vv",
    "git branch --show-current",
    "git branch --contains HEAD",
    "git branch --list 'feat/*'",
  ]) {
    assert.equal(getBlockedBashReason(command), undefined, command);
    assert.equal(await call("bash", { command }), undefined, command);
  }
}

export function testInspectionRuntime(loadRuntime, { tool, getGuard, report, emptyOutput }) {
  const load = async () => (await loadRuntime()).__test__;

  test(tool + " bash guard blocks grouped gh browser flags", async () => {
    const { getBlockedBashReason } = await load();
    assert.match(getBlockedBashReason("gh pr view 1 -cw"), /blocks gh --web/);
    assert.match(getBlockedBashReason("gh pr view 123 -cw=true"), /blocks gh --web/);
  });

  test(tool + " enforces read-only access and the final turn", async (t) => {
    const utils = await load();
    assert.ok(utils.SUBAGENT_MCP_TOOLS.includes("mcp__*"));
    const { cwd, handlers, call } = await setupGuard(t, getGuard(utils), 3);
    const outside = await mkdtemp(path.join(os.tmpdir(), "inspection-outside-"));
    t.after(() => rm(outside, { recursive: true, force: true }));
    await mkdir(path.join(cwd, "src"));

    for (const name of ["write", "edit", "subagent"]) {
      const result = await call(name, { path: "x" });
      assert.equal(result?.block, true, `${name} should be blocked`);
    }
    assert.equal(await call("mcp__server__tool"), undefined);
    assert.equal((await call("read", { path: path.join(outside, "x") }))?.block, true);
    assert.equal((await call("ls", { path: "../" }))?.block, true);

    for (const [command, expected] of [
      ["git diff --cached --no-color", /'diff' .*'--no-ext-diff' .*'--cached' '--no-color'$/],
      ["git status --short --untracked-files=all", /'status' .*'--short' '--untracked-files=all'$/],
    ]) {
      const input = { command };
      assert.equal(await call("bash", input), undefined, command);
      assert.equal(input.timeout, 30);
      assert.match(input.command, /'--no-pager'/);
      assert.match(input.command, expected);
    }
    for (const command of [
      "git commit -m x",
      "git add .",
      "git diff > out.txt",
      "git diff | cat",
      "git status && rm -rf .",
      "rm -rf src",
      "npm publish",
      "gh pr merge 1",
      "gh api -X POST repos/o/r/issues",
      "git diff --ext-diff",
    ]) {
      assert.equal((await call("bash", { command }))?.block, true, command);
    }

    await handlers.get("turn_start")({ turnIndex: 2 });
    const final = await call("read", { path: "src" });
    assert.equal(final.block, true);
    assert.match(final.reason, new RegExp("final " + tool + " turn 3/3"));
  });

  test(tool + " clamps medium thinking to model capabilities", async () => {
    const { resolveThinkingLevel } = await load();
    const model = { provider: "p", id: "m", reasoning: true };
    const run = (overrides) => resolveThinkingLevel({ ...model, ...overrides }, "medium").effective;
    assert.equal(run(), "medium");
    assert.equal(run({ reasoning: false }), "off");
    assert.equal(run({ thinkingLevelMap: { medium: null } }), "high");
  });

  test(tool + " appends run details and reports empty output", async () => {
    const { appendRunDetails } = await load();
    const details = {
      status: "done",
      cwd: "/repo",
      turns: 2,
      toolCalls: [{ name: "bash", args: { command: "git diff" } }],
      startedAt: 0,
      endedAt: 1500,
      modelRef: "p/m",
      effectiveThinkingLevel: "medium",
    };
    const text = appendRunDetails(report, details);
    assert.match(text, /Run details: model p\/m; thinking medium; 2 turn\(s\); 1 tool call\(s\)/);
    assert.match(text, /bash git diff/);
    assert.match(appendRunDetails("", details), emptyOutput);
  });

  test(tool + " permits only read-only git branch flags", async (t) => {
    const utils = await load();
    await checkBranchGuard(t, utils, getGuard(utils));
  });
}
