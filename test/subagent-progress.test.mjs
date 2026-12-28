import assert from "node:assert/strict";
import test from "node:test";
import { stripVTControlCharacters } from "node:util";

import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-ai/providers/faux";
import { initTheme, ToolExecutionComponent } from "@earendil-works/pi-coding-agent";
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

async function createRun(t, role, responses, { tokensPerSecond } = {}) {
  const { load, faux } = await createRuntimeFixture(t, {
    fallback: true,
    tokenSize: { min: 1, max: 1 },
    tokensPerSecond,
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
        assert.equal(rendered.includes("missing-75.txt"), expanded);
        assert.match(rendered, /✗ .*missing-76\.txt/);
        assert.equal(rendered.includes("…"), !expanded);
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
    const { run, tool } = await createRun(t, role, [
      failedReads(1, 1, "same-id"),
      fauxAssistantMessage([], { stopReason: "error", errorMessage: "model not found" }),
      failedReads(2, 1, "same-id"),
      fauxAssistantMessage("done"),
    ]);
    const result = await run();
    const { details } = result;
    assert.equal(details.status, "done", details.error);
    assert.deepEqual(
      details.toolCalls.map((call) => call.args.path),
      ["missing-1.txt", "missing-2.txt"],
    );
    assert.equal(details.toolCallCount, 2);
    if (role === "librarian") {
      assert.ok(details.toolCalls.every((call) => call.isError));
      const rendered = tool
        .renderResult(result, { expanded: true, isPartial: false }, theme, {})
        .render(200)
        .join("\n");
      assert.match(rendered, /4 turns • 2 tools/);
      assert.match(rendered, /Tools:/);
      assert.doesNotMatch(rendered, /Recent tools:/);
    }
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

function narration() {
  return fauxAssistantMessage(
    [fauxText("Inspecting."), fauxToolCall("read", { path: "missing.txt" })],
    { stopReason: "toolUse" },
  );
}

function renderPreview({ tool, params, ctx }, update) {
  const component = new ToolExecutionComponent(
    tool.name,
    "fixture",
    params,
    { showImages: false },
    tool,
    { requestRender() {} },
    ctx.cwd,
  );
  component.markExecutionStarted();
  component.updateResult({ ...update, isError: false }, true);
  return [false, true].map((expanded) => {
    component.setExpanded(expanded);
    return stripVTControlCharacters(component.render(200).join("\n"));
  });
}

for (const role of reports) {
  test(`${role} streams only the current assistant message in both preview modes`, async (t) => {
    const fixture = await createRun(t, role, [narration(), fauxAssistantMessage("Check passed.")]);
    const updates = [];
    const result = await fixture.run((update) => {
      if (update.details.status === "running") updates.push(structuredClone(update));
    });
    const texts = updates.map((update) => update.content[0].text);
    assert.match(texts[0], /^\(.*\.\.\.\)$/);
    assert.ok(texts.includes("Inspecting."), JSON.stringify(texts));
    // One-token faux chunks give multiple deltas in each message.
    assert.ok(texts.includes("Chec"));
    const preview = updates.find((update) => update.content[0].text === "Check passed.");
    assert.ok(preview);
    for (const display of renderPreview(fixture, preview)) {
      assert.match(display, /Check passed\./);
      assert.doesNotMatch(display, /Inspecting|\.\.\.\)/);
    }
    assert.equal(result.details.status, "done");
    assert.match(result.content[0].text, /^Check passed\.\n/);
  });
}

test("code-reviewer drops partial text before switching models", async (t) => {
  const { run } = await createRun(t, "code-reviewer", [
    fauxAssistantMessage("Discard.", { stopReason: "error", errorMessage: "model not found" }),
    fauxAssistantMessage("Fresh answer."),
  ]);
  const texts = [];
  const result = await run(({ content, details }) => {
    if (details.status === "running") texts.push(content[0].text);
  });
  assert.equal(result.details.status, "done");
  assert.ok(texts.includes("Discard."), JSON.stringify(texts));
  assert.ok(texts.includes("Fresh answer."));
  assert.ok(texts.slice(texts.lastIndexOf("Discard.") + 1).includes(texts[0]));
  assert.doesNotMatch(result.content[0].text, /Discard/);
});

test("an empty assistant reply cannot promote narration to a final answer", async (t) => {
  const { run } = await createRun(t, "developer", [narration(), fauxAssistantMessage([])]);
  const result = await run();
  assert.equal(result.details.status, "error");
  assert.doesNotMatch(result.content[0].text, /Inspecting/);
});

test("aborting a streamed preview replaces partial text in both modes", async (t) => {
  const fixture = await createRun(
    t,
    "repo-scout",
    [fauxAssistantMessage("Checking the repository.")],
    { tokensPerSecond: 100 },
  );
  const controller = new AbortController();
  const updates = [];
  const result = await fixture.run((update) => {
    updates.push(structuredClone(update));
    if (update.content[0].text.includes("Chec")) controller.abort();
  }, controller.signal);
  assert.equal(result.details.status, "aborted");
  const aborted = updates.findIndex((update) => update.details.status === "aborted");
  assert.ok(aborted > 0);
  for (const update of updates.slice(aborted)) {
    for (const display of renderPreview(fixture, update)) {
      assert.match(display, /Aborted/);
      assert.doesNotMatch(display, /Chec/);
    }
  }
});

test("reused tool call IDs keep separate success and failure records", async () => {
  const { finishToolCall } = await import("../shared/subagent-tool-calls/subagent-tool-calls.ts");
  const details = { toolCalls: [{ id: "r", name: "read", startedAt: 1 }] };
  finishToolCall(details, "r", false);
  const first = { ...details.toolCalls[0] };
  details.toolCalls.push({ id: "r", name: "ls", startedAt: 2 });
  finishToolCall(details, "r", true);
  assert.deepEqual(details.toolCalls[0], first);
  assert.equal(details.toolCalls[1].isError, true);
  assert.ok(details.toolCalls.every((c) => c.endedAt > 0));
});

test("shared tool previews preserve role clipping and compact or decimal time", async () => {
  const { describeToolCall, shorten } =
    await import("../shared/subagent-tool-calls/subagent-tool-calls.ts");
  const { formatDuration } = await import("../shared/child-usage/duration.ts");
  assert.equal(
    describeToolCall({ name: "read", args: { file_path: "notes", offset: 2, limit: 3 } }),
    "read notes:2-4",
  );
  assert.equal(
    describeToolCall({ name: "find", args: { pattern: "x".repeat(51) } }),
    `find ${"x".repeat(50)} .`,
  );
  assert.equal(
    describeToolCall(
      { name: "bash", args: { command: "a   b   c" } },
      { clip: shorten, commandLimit: 4 },
    ),
    "bash a b…",
  );
  assert.equal(describeToolCall({ name: "ls", args: null }), "ls .");
  assert.equal(formatDuration(90_000), "1.5m");
  assert.equal(formatDuration(90_000, "compact"), "1m 30s");
  assert.equal(formatDuration(59_990, "compact"), "1m 0s");
});
