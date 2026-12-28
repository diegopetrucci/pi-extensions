import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modulePath = path.join(repoRoot, "extensions/dynamic-context-pruning/index.ts");
const dcp = await import(pathToFileURL(modulePath).href);

const {
  defaultConfig,
  runDynamicContextPruningPipeline,
  applyPruneDecision,
  proposalToDecisionRecord,
  findToolCallPairIndices,
  collectCompletedToolCallOccurrences,
  buildPrunableItems,
  buildIdempotencyKey,
  classifyAgentStateFromMessages,
} = dcp;

function toolCallMessages({
  toolCallId = "call_1",
  toolName = "bash",
  isError = false,
  resultText = "a".repeat(500),
} = {}) {
  return [
    { role: "user", content: "do the thing", timestamp: 1 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: toolCallId, name: toolName, arguments: { command: "ls" } }],
      timestamp: 2,
    },
    {
      role: "toolResult",
      toolCallId,
      toolName,
      content: [{ type: "text", text: resultText }],
      isError,
      timestamp: 3,
    },
    { role: "assistant", content: [{ type: "text", text: "done" }], timestamp: 4 },
  ];
}

test("pipeline is a no-op when disabled", () => {
  const messages = toolCallMessages();
  const config = { ...defaultConfig(), enabled: false };
  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });
  assert.equal(result.messages, messages);
  assert.deepEqual(result.newlyAppliedDecisions, []);
});

test("bounded nestedCalls remain metadata and do not create child prune targets or token attribution", () => {
  const messages = toolCallMessages({ resultText: "parent output" });
  messages[2].nestedCalls = {
    complete: false,
    calls: [{ id: "call_1/1", name: "read", arguments: { path: "/not-transcript" }, status: "ok" }],
  };

  const occurrences = collectCompletedToolCallOccurrences(messages);
  assert.deepEqual(
    occurrences.map((occurrence) => occurrence.toolCallId),
    ["call_1"],
  );
  const items = buildPrunableItems(messages, new Map(), new Set());
  assert.deepEqual(
    items.map((item) => item.toolCallId),
    ["call_1"],
  );
  assert.equal(items[0].estimatedTokens, Math.ceil("parent output".length / 4));
  assert.equal(messages.length, 4);
  assert.equal(messages.filter((message) => message.toolCallId === "call_1/1").length, 0);
});

test("applyPruneDecision replaces tool result content in place, preserving ids/order (pairing invariant)", () => {
  const messages = toolCallMessages();
  const decision = proposalToDecisionRecord({
    strategyId: "test-strategy",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "stale output",
  });

  const before = JSON.parse(JSON.stringify(messages));
  const result = applyPruneDecision(messages, decision);

  assert.equal(result.applied, true);
  assert.ok(result.charsRemoved > 0);

  // Same length, same roles/order as before -> no message was dropped.
  assert.equal(messages.length, before.length);
  messages.forEach((message, index) => assert.equal(message.role, before[index].role));

  // toolCall / toolResult ids are unchanged -> no orphan pairs possible.
  assert.equal(messages[1].content[0].id, "call_1");
  assert.equal(messages[2].toolCallId, "call_1");
  assert.equal(messages[2].toolName, before[2].toolName);
  assert.equal(messages[2].isError, before[2].isError);

  // Content was replaced with a placeholder, not left untouched or removed.
  assert.equal(messages[2].content.length, 1);
  assert.equal(messages[2].content[0].type, "text");
  assert.ok(messages[2].content[0].text.includes("pruned by dynamic-context-pruning"));
  assert.notEqual(messages[2].content[0].text, before[2].content[0].text);

  // Assistant/user text blocks are never touched.
  assert.deepEqual(messages[0], before[0]);
  assert.deepEqual(messages[3], before[3]);
});

test("applyPruneDecision only redacts tool_call_input for errored calls", () => {
  const successMessages = toolCallMessages({ isError: false });
  const errorMessages = toolCallMessages({ toolCallId: "call_2", isError: true });

  const successDecision = proposalToDecisionRecord({
    strategyId: "test-strategy",
    toolCallId: "call_1",
    kind: "tool_call_input",
    reason: "redundant input",
  });
  const errorDecision = proposalToDecisionRecord({
    strategyId: "test-strategy",
    toolCallId: "call_2",
    kind: "tool_call_input",
    reason: "redundant input",
  });

  const successResult = applyPruneDecision(successMessages, successDecision);
  assert.equal(successResult.applied, false, "must never redact input for a successful tool call");
  assert.deepEqual(successMessages[1].content[0].arguments, { command: "ls" });

  const errorResult = applyPruneDecision(errorMessages, errorDecision);
  assert.equal(errorResult.applied, true);
  assert.deepEqual(errorMessages[1].content[0].arguments, {
    pruned: true,
    reason: "redundant input",
  });
  // The tool call id/name/type are preserved; only arguments changed.
  assert.equal(errorMessages[1].content[0].id, "call_2");
  assert.equal(errorMessages[1].content[0].name, "bash");
});

test("applyPruneDecision gracefully no-ops when the target toolCallId is absent (e.g. after compaction)", () => {
  const messages = toolCallMessages();
  const decision = proposalToDecisionRecord({
    strategyId: "test-strategy",
    toolCallId: "does-not-exist",
    kind: "tool_result_content",
    reason: "stale output",
  });
  const before = JSON.parse(JSON.stringify(messages));
  const result = applyPruneDecision(messages, decision);
  assert.equal(result.applied, false);
  assert.equal(result.charsRemoved, 0);
  assert.deepEqual(messages, before);
});

test("pipeline degrades gracefully when a persisted decision references an absent message", () => {
  const messages = toolCallMessages();
  const staleDecision = proposalToDecisionRecord({
    strategyId: "old-strategy",
    toolCallId: "gone-call-id",
    kind: "tool_result_content",
    reason: "no longer present",
  });

  const result = runDynamicContextPruningPipeline({
    messages,
    config: defaultConfig(),
    persistedDecisions: [staleDecision],
    knownIdempotencyKeys: new Set([staleDecision.idempotencyKey]),
  });

  // No crash, no messages dropped, and nothing new to persist.
  assert.equal(result.messages.length, messages.length);
  assert.deepEqual(result.newlyAppliedDecisions, []);
});

test("propose/apply split: a strategy proposes, the pipeline applies and reports it for appendEntry exactly once", (t) => {
  const fakeStrategy = {
    id: "test-strategy",
    propose: () => [
      {
        strategyId: "test-strategy",
        toolCallId: "call_1",
        kind: "tool_result_content",
        reason: "stale output",
      },
    ],
  };
  dcp.STRATEGIES.push(fakeStrategy);
  t.after(() => {
    const idx = dcp.STRATEGIES.indexOf(fakeStrategy);
    if (idx >= 0) dcp.STRATEGIES.splice(idx, 1);
  });

  const messages = toolCallMessages();
  // Recency protection and the net-benefit gate are orthogonal to
  // propose/apply/persist; disable both here.
  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
    gate: { ...defaultConfig().gate, mode: "off" },
  };
  const idempotencyKey = buildIdempotencyKey({
    strategyId: "test-strategy",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "x",
  });

  // First call: nothing persisted yet -> the proposal must be applied and reported once.
  const firstCall = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });
  assert.equal(firstCall.newlyAppliedDecisions.length, 1);
  assert.equal(firstCall.newlyAppliedDecisions[0].idempotencyKey, idempotencyKey);
  assert.ok(firstCall.messages[2].content[0].text.includes("pruned by"));

  // Second call: the same decision is now persisted/known -> it must still be
  // applied (pruning is recomputed every call) but never re-reported.
  const persistedDecision = firstCall.newlyAppliedDecisions[0];
  const secondCall = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [persistedDecision],
    knownIdempotencyKeys: new Set([persistedDecision.idempotencyKey]),
  });
  assert.equal(
    secondCall.newlyAppliedDecisions.length,
    0,
    "must not re-report an already-known decision",
  );
  assert.ok(secondCall.messages[2].content[0].text.includes("pruned by"));
});

// ---------------------------------------------------------------------------
// Overlapping-target collapse (pe-j7sb): two strategies proposing a decision
// for the SAME (kind, toolCallId) must collapse to exactly one gate
// candidate / applied decision, chosen deterministically by STRATEGIES array
// order (earlier wins), and must never double-count savings/stats.
// ---------------------------------------------------------------------------

function offGateNoRecencyConfig() {
  return {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
    gate: { ...defaultConfig().gate, mode: "off" },
  };
}

test("two fresh strategies proposing the same toolCallId collapse to one gate candidate / one applied decision, winner by STRATEGIES order", (t) => {
  const stratA = {
    id: "fake-overlap-a",
    propose: () => [
      {
        strategyId: "fake-overlap-a",
        toolCallId: "call_1",
        kind: "tool_result_content",
        reason: "reason-a",
        placeholder: "PLACEHOLDER_A",
      },
    ],
  };
  const stratB = {
    id: "fake-overlap-b",
    propose: () => [
      {
        strategyId: "fake-overlap-b",
        toolCallId: "call_1",
        kind: "tool_result_content",
        reason: "reason-b",
        placeholder: "PLACEHOLDER_B",
      },
    ],
  };
  // Pushed in this order -> stratA is earlier in STRATEGIES and must win.
  dcp.STRATEGIES.push(stratA, stratB);
  t.after(() => {
    for (const s of [stratA, stratB]) {
      const idx = dcp.STRATEGIES.indexOf(s);
      if (idx >= 0) dcp.STRATEGIES.splice(idx, 1);
    }
  });

  const messages = toolCallMessages();
  const result = runDynamicContextPruningPipeline({
    messages,
    config: offGateNoRecencyConfig(),
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });

  assert.equal(
    result.gate.accepted.length,
    1,
    "exactly one gate candidate should survive the collapse",
  );
  assert.equal(result.gate.rejected.length, 0);
  assert.equal(
    result.newlyAppliedDecisions.length,
    1,
    "exactly one decision should be applied/persisted",
  );
  assert.equal(result.newlyAppliedStats.length, 1, "savings must be counted exactly once");

  // Deterministic winner: earlier STRATEGIES entry (stratA) wins.
  assert.equal(result.newlyAppliedDecisions[0].strategyId, "fake-overlap-a");
  assert.equal(result.gate.accepted[0].strategyId, "fake-overlap-a");
  assert.ok(result.messages[2].content[0].text.includes("PLACEHOLDER_A"));
  assert.ok(!result.messages[2].content[0].text.includes("PLACEHOLDER_B"));
});

test("overlap collapse does not affect non-overlapping targets (regression)", (t) => {
  const stratA = {
    id: "fake-nonoverlap-a",
    propose: () => [
      {
        strategyId: "fake-nonoverlap-a",
        toolCallId: "call_1",
        kind: "tool_result_content",
        reason: "reason-a",
        placeholder: "PLACEHOLDER_A",
      },
    ],
  };
  const stratB = {
    id: "fake-nonoverlap-b",
    propose: () => [
      {
        strategyId: "fake-nonoverlap-b",
        toolCallId: "call_2",
        kind: "tool_result_content",
        reason: "reason-b",
        placeholder: "PLACEHOLDER_B",
      },
    ],
  };
  dcp.STRATEGIES.push(stratA, stratB);
  t.after(() => {
    for (const s of [stratA, stratB]) {
      const idx = dcp.STRATEGIES.indexOf(s);
      if (idx >= 0) dcp.STRATEGIES.splice(idx, 1);
    }
  });

  // Distinct tool names/args so the built-in `dedupe` strategy never fires
  // here — this test is isolated to the two fake strategies' non-overlapping
  // targets.
  const messages = [
    ...toolCallMessages({
      toolCallId: "call_1",
      toolName: "bash",
      resultText: "a".repeat(500),
    }).slice(0, 3),
    ...toolCallMessages({ toolCallId: "call_2", toolName: "read", resultText: "b".repeat(500) }),
  ];

  const result = runDynamicContextPruningPipeline({
    messages,
    config: offGateNoRecencyConfig(),
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });

  assert.equal(
    result.gate.accepted.length,
    2,
    "both non-overlapping targets should still be gate candidates",
  );
  assert.equal(
    result.newlyAppliedDecisions.length,
    2,
    "both non-overlapping targets should still be applied",
  );
  const strategyIds = result.newlyAppliedDecisions.map((d) => d.strategyId).sort();
  assert.deepEqual(strategyIds, ["fake-nonoverlap-a", "fake-nonoverlap-b"]);
});

test("a persisted decision and a fresh decision targeting the same toolCallId do not double-count stats (pe-j7sb)", (t) => {
  const persistedDecision = proposalToDecisionRecord({
    strategyId: "old-strategy",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "persisted reason",
    placeholder: "PERSISTED_PLACEHOLDER",
  });

  const freshOverlap = {
    id: "fake-fresh-overlap",
    propose: () => [
      {
        strategyId: "fake-fresh-overlap",
        toolCallId: "call_1",
        kind: "tool_result_content",
        reason: "fresh reason",
        placeholder: "FRESH_PLACEHOLDER",
      },
    ],
  };
  dcp.STRATEGIES.push(freshOverlap);
  t.after(() => {
    const idx = dcp.STRATEGIES.indexOf(freshOverlap);
    if (idx >= 0) dcp.STRATEGIES.splice(idx, 1);
  });

  const messages = toolCallMessages();
  const result = runDynamicContextPruningPipeline({
    messages,
    config: offGateNoRecencyConfig(),
    persistedDecisions: [persistedDecision],
    knownIdempotencyKeys: new Set([persistedDecision.idempotencyKey]),
  });

  // The persisted decision is not newly-reported (already known), and the
  // overlapping fresh decision must be skipped entirely (already-pruned
  // guard) rather than silently re-applied and credited stats.
  assert.equal(
    result.newlyAppliedDecisions.length,
    0,
    "no new decision should be reported for this call",
  );
  assert.equal(
    result.newlyAppliedStats.length,
    0,
    "no stats should be double-counted for the same target",
  );
  // The persisted decision's placeholder wins (applied first in allCandidates order).
  assert.ok(result.messages[2].content[0].text.includes("PERSISTED_PLACEHOLDER"));
  assert.ok(!result.messages[2].content[0].text.includes("FRESH_PLACEHOLDER"));
});

test("a persisted-vs-fresh overlap must not inflate the net-benefit gate's totalTokensRemoved (pe-j7sb follow-up)", (t) => {
  // call_2 is a genuinely NEW fresh candidate: its savings alone are small
  // enough that the gate (threshold 20) rejects it. call_1 is already
  // claimed by a persisted decision from a different strategy; a fresh
  // strategy also proposes for call_1 (idempotencyKey differs because
  // strategyId differs, so it survives the `seenKeys` self-dedup and is not
  // collapsed by the fresh-vs-fresh collapse either, since it has no fresh
  // sibling on the same target). Without the fix, that fresh decision's
  // estimated savings (computed against the still-unpruned original
  // content) are added to `gateCandidates` and double the batch's
  // `totalTokensRemoved`, which is enough to flip the gate from REJECT to
  // ACCEPT for the whole batch -- even though the apply loop's
  // `appliedTargetKeys` guard would correctly skip applying the fresh
  // decision. With the fix, the fresh decision is excluded from
  // `gateCandidates` before the gate ever runs, so only call_2's genuine
  // savings are counted and the batch stays rejected.
  const persistedDecision = proposalToDecisionRecord({
    strategyId: "old-strategy",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "persisted reason",
    placeholder: "PERSISTED_PLACEHOLDER",
  });

  const freshReal = {
    id: "fake-real",
    propose: () => [
      {
        strategyId: "fake-real",
        toolCallId: "call_2",
        kind: "tool_result_content",
        reason: "real reason",
      },
    ],
  };
  const freshOverlap = {
    id: "fake-overlap",
    propose: () => [
      {
        strategyId: "fake-overlap",
        toolCallId: "call_1",
        kind: "tool_result_content",
        reason: "overlap reason",
      },
    ],
  };
  dcp.STRATEGIES.push(freshReal, freshOverlap);
  t.after(() => {
    for (const s of [freshReal, freshOverlap]) {
      const idx = dcp.STRATEGIES.indexOf(s);
      if (idx >= 0) dcp.STRATEGIES.splice(idx, 1);
    }
  });

  // call_2 (small, genuinely-new savings) comes BEFORE call_1 (already
  // claimed by the persisted decision) so `earliestPosition` -- and thus
  // `tailTokensAfterEarliestChange` -- is identical whether or not the
  // overlap candidate is (incorrectly) included; only `totalTokensRemoved`
  // differs between the buggy and fixed behavior, isolating exactly the gap
  // this fix closes.
  const messages = [
    ...toolCallMessages({ toolCallId: "call_2", toolName: "read", resultText: "b".repeat(200) }),
    ...toolCallMessages({ toolCallId: "call_1", toolName: "bash", resultText: "a".repeat(500) }),
  ];

  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
    // Disabled here (pe-qdzb's minCharsSaved floor is irrelevant to what this
    // test isolates: the gate's double-count exclusion, not the floor).
    // call_2's small candidate would otherwise be dropped before the gate.
    thresholds: { ...defaultConfig().thresholds, minCharsSaved: 0 },
    gate: {
      ...defaultConfig().gate,
      mode: "on",
      cachedPriceRatio: 0.1,
      breakEvenThreshold: 20,
      breakEvenThresholdByState: { idle: 20, mid_loop: 20 },
    },
  };

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [persistedDecision],
    knownIdempotencyKeys: new Set([persistedDecision.idempotencyKey]),
  });

  // Without the fix: totalTokensRemoved would be 33 (call_2) + 107
  // (call_1's erroneous re-estimate) = 140, well past the threshold ->
  // ACCEPTED. With the fix: only call_2's 33 tokens are ever gate
  // candidates, so the batch stays REJECTED (33 tokens removed isn't
  // enough to amortize the cache-bust penalty at threshold 20).
  assert.equal(
    result.gate.totalTokensRemoved,
    33,
    "gate must only ever see call_2's genuine savings, never call_1's claimed-target overlap",
  );
  assert.equal(
    result.gate.accepted.length,
    0,
    "the batch must be rejected once the double-count is removed",
  );
  assert.equal(
    result.gate.rejected.length,
    1,
    "only the genuinely-new call_2 candidate should reach the gate at all",
  );
  assert.equal(result.gate.rejected[0].strategyId, "fake-real");

  // Nothing new applied this call: call_2 was rejected by the gate, and
  // call_1's fresh proposal was excluded before gating (its target is
  // already claimed by the persisted decision).
  assert.equal(result.newlyAppliedDecisions.length, 0);
  assert.equal(result.newlyAppliedStats.length, 0);
  assert.ok(result.messages[6].content[0].text.includes("PERSISTED_PLACEHOLDER"));
});

test("buildIdempotencyKey is stable for the same strategy/kind/toolCallId", () => {
  const pair = findToolCallPairIndices(toolCallMessages(), "call_1");
  assert.equal(pair.assistantIndex, 1);
  assert.equal(pair.resultIndex, 2);

  const keyA = buildIdempotencyKey({
    strategyId: "s",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "x",
  });
  const keyB = buildIdempotencyKey({
    strategyId: "s",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "y",
  });
  assert.equal(keyA, keyB, "idempotency key must not depend on the (possibly varying) reason text");
});

// ---------------------------------------------------------------------------
// pe-zy4s: agent-state detection actually reaches the gate
// ---------------------------------------------------------------------------

test("runDynamicContextPruningPipeline: agentState classified from the message payload reaches the net-benefit gate threshold", () => {
  // This mirrors exactly what the `context` event handler does: classify the
  // agent state from the message payload, then pass it through to the
  // pipeline. Using a distinct per-state threshold config makes it directly
  // observable that the classified state -- not a hardcoded default -- is
  // what determines `result.gate.threshold`.
  const config = {
    ...defaultConfig(),
    gate: { ...defaultConfig().gate, breakEvenThresholdByState: { idle: 5, mid_loop: 40 } },
  };

  const idleMessages = [{ role: "user", content: "do the thing", timestamp: 1 }];
  assert.equal(classifyAgentStateFromMessages(idleMessages), "idle");
  const idleResult = runDynamicContextPruningPipeline({
    messages: idleMessages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
    agentState: classifyAgentStateFromMessages(idleMessages),
  });
  assert.equal(idleResult.gate.threshold, 5);

  const midLoopMessages = [
    { role: "user", content: "do the thing", timestamp: 1 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "call_1", name: "bash", arguments: { command: "ls" } }],
      timestamp: 2,
    },
    {
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "bash",
      content: [{ type: "text", text: "ok" }],
      isError: false,
      timestamp: 3,
    },
  ];
  assert.equal(classifyAgentStateFromMessages(midLoopMessages), "mid_loop");
  const midLoopResult = runDynamicContextPruningPipeline({
    messages: midLoopMessages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
    agentState: classifyAgentStateFromMessages(midLoopMessages),
  });
  assert.equal(midLoopResult.gate.threshold, 40);
});

function readRun(later, prior = [], config = defaultConfig()) {
  const first = toolCallMessages({
    toolCallId: "a",
    toolName: "read",
    resultText: "original".repeat(3000),
  });
  first[1].content[0].arguments = { path: "a.txt" };
  const next = structuredClone(first);
  next[1].content[0].id = next[2].toolCallId = "b";
  next[1].content[0].arguments.path = later?.path ?? "a.txt";
  Object.assign(next[2], { content: [{ type: "text", text: "retry" }] }, later?.result);
  return runDynamicContextPruningPipeline({
    messages: [
      ...first,
      ...(later ? [...next] : []),
      ...Array.from({ length: 5 }, () => ({ role: "user", content: "later" })),
    ],
    config,
    cwd: "/repo",
    persistedDecisions: prior,
    knownIdempotencyKeys: new Set(prior.map((d) => d.idempotencyKey)),
  });
}
test("a retry must deliver the original read even when the arguments match", () => {
  for (const result of [
    { isError: true },
    ...[0, 2].map((outputLines) => ({ details: { truncation: { truncated: true, outputLines } } })),
  ]) {
    assert.match(readRun({ result }).messages[2].content[0].text, /original/);
  }
  assert.equal(readRun({}).newlyAppliedDecisions[0].strategyId, "dedupe");
});

test("automatic replay requires a visible covering successor and respects manual prunes", () => {
  for (const path of ["a.txt", "./a.txt"]) {
    const prior = readRun({ path }).newlyAppliedDecisions;
    assert.equal(prior.length, 1);
    const disabled = defaultConfig();
    disabled.strategies.dedupe.enabled = disabled.strategies.supersededFileOps.enabled = false;
    for (const later of [undefined, { path, result: { isError: true } }])
      assert.match(readRun(later, prior, disabled).messages[2].content[0].text, /original/);
    assert.match(readRun({ path }, prior, disabled).messages[2].content[0].text, /pruned by/);
    assert.match(
      readRun(undefined, [{ ...prior[0], source: "manual" }]).messages[2].content[0].text,
      /pruned by/,
    );
  }
});

test("read previews omit unusable ranges while retaining historical numeric strings", async () => {
  const { formatReadLineRange } = await import("../shared/read-range/read-range.ts");
  for (const limit of [0, -1, 0.2, "x", Number.MAX_SAFE_INTEGER]) {
    assert.equal(formatReadLineRange({ offset: 10, limit }), "");
  }
  assert.equal(formatReadLineRange({ offset: "10", limit: "2" }), ":10-11");
});
