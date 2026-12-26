import assert from "node:assert/strict";
import test from "node:test";

import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { createRuntimeFixture } from "./support/subagent-runtime.mjs";

const reports = [
  "code-reviewer",
  "developer",
  "diff-summarizer",
  "repo-scout",
  "test-runner",
  "web-scout",
];
const theme = { fg: (_kind, text) => text, bold: (text) => text };
initTheme("dark");

async function createRun(t, role, responses) {
  const { load, faux } = await createRuntimeFixture(t, {
    fallback: true,
    tokenSize: { min: 1, max: 1 },
  });
  faux.setResponses(responses);
  const fixture = await load(role);
  t.after(fixture.shutdown);
  const { tool, params, ctx } = fixture;
  return {
    ...fixture,
    run: (onUpdate, signal) => tool.execute("fixture", params, signal, onUpdate, ctx),
  };
}

// Missing files produce real failed starts without executing shell commands.
function failedReads(first, count, idPrefix = `batch-${first}`) {
  const calls = Array.from({ length: count }, (_, i) =>
    fauxToolCall("read", { path: `missing-${first + i}.txt` }, { id: `${idPrefix}-${i}` }),
  );
  return fauxAssistantMessage(calls, { stopReason: "toolUse" });
}

function activity(cap) {
  return [failedReads(1, cap - 1), failedReads(cap, 2), fauxAssistantMessage("done")];
}

function assertRecent(details, cap) {
  assert.equal(details.status, "done", details.error);
  assert.equal(details.toolCalls.length, cap);
  assert.equal(details.toolCalls[0].args.path, "missing-2.txt");
  assert.equal(details.toolCalls.at(-1).args.path, `missing-${cap + 1}.txt`);
  assert.equal(details.toolCallCount, cap + 1);
}

for (const role of [...reports, "triage-comments", "librarian"]) {
  test(`${role} counts failed starts across turns and keeps only the latest 80`, async (t) => {
    const { run, tool } = await createRun(t, role, activity(80));
    const sizes = new Map();
    const result = await run(({ details }) =>
      sizes.set(details.toolCallCount, details.toolCalls.length),
    );
    assertRecent(result.details, 80);
    for (const n of [0, 79, 80, 81]) assert.equal(sizes.get(n), Math.min(80, n));

    if (reports.includes(role)) {
      const text = result.content[0].text;
      assert.match(text, /81 tool call\(s\)/);
      assert.match(text, /recent tools/i);
      assert.doesNotMatch(text, /missing-1\.txt/);
    } else {
      assert.equal(result.details.toolCalls.at(-1).isError, true);
      const render = (details, expanded) =>
        tool
          .renderResult({ ...result, details }, { expanded, isPartial: false }, theme, {})
          .render(200)
          .join("\n");
      for (const expanded of [true, false]) {
        const rendered = render(result.details, expanded);
        assert.match(rendered, /81 tools/);
        assert.match(rendered, /Recent/);
        assert.match(rendered, /missing-81\.txt/);
        assert.doesNotMatch(rendered, /missing-1\.txt/);
      }
      const { toolCallCount, ...legacy } = result.details;
      assert.match(render(legacy, false), /80 tools/);
    }
  });
}

test("workflow audit displays and saves all starts even after dropping its history", async (t) => {
  const { ctx, pi, utils } = await createRun(t, "agent-workflow-audit", activity(120));
  const statuses = new Set();
  let widget;
  ctx.hasUI = true;
  ctx.ui = {
    theme,
    setStatus(_id, text) {
      if (text) statuses.add(Number(text.match(/(\d+) tools/)?.[1]));
    },
    setWidget(_id, lines) {
      if (lines) widget = lines.join("\n");
    },
  };
  const { details, report } = await utils.runAudit(pi, ctx, { planOnly: true });
  assertRecent(details, 120);
  for (const n of [0, 119, 120, 121]) assert.ok(statuses.has(n));
  assert.match(widget, /121 tool call\(s\)/);
  assert.match(widget, /missing-121\.txt/);
  assert.match(utils.appendRunBoundary(report, details), /121 tool call\(s\)/);
  const saved = utils.toParentDetails(details);
  assert.equal(saved.toolCallCount, 121);
  assert.deepEqual(saved.toolCalls, []);
  assert.equal(utils.toParentDetails(saved).toolCallCount, 121);
  const { toolCallCount, ...legacy } = details;
  assert.equal(utils.toParentDetails(legacy).toolCallCount, 120);
});

for (const role of ["code-reviewer", "librarian"]) {
  test(`${role} counts starts across model fallback`, async (t) => {
    const { run } = await createRun(t, role, [
      failedReads(1, 1, "same-id"),
      fauxAssistantMessage([], { stopReason: "error", errorMessage: "model not found" }),
      failedReads(2, 1, "same-id"),
      fauxAssistantMessage("done"),
    ]);
    const { details } = await run();
    assert.equal(details.status, "done", details.error);
    assert.deepEqual(
      details.toolCalls.map((call) => call.args.path),
      ["missing-1.txt", "missing-2.txt"],
    );
    assert.equal(details.toolCallCount, 2);
    if (role === "librarian") assert.ok(details.toolCalls.every((call) => call.isError));
  });
}

test("librarian failure diagnostics include calls from earlier attempts", async (t) => {
  const { run } = await createRun(t, "librarian", [
    failedReads(1, 2),
    fauxAssistantMessage([], { stopReason: "error", errorMessage: "model not found" }),
    failedReads(3, 80),
    fauxAssistantMessage([]),
  ]);
  const result = await run();
  assert.equal(result.details.status, "error");
  assert.match(result.content[0].text, /toolCalls=82\./);
});
