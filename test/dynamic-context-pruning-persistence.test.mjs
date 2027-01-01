import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modulePath = path.join(repoRoot, "extensions/dynamic-context-pruning/index.ts");
const dcp = await import(pathToFileURL(modulePath).href);

const {
  proposalToDecisionRecord,
  parseDecisionRecord,
  resolvePruneTombstoneState,
  runDynamicContextPruningPipeline,
  defaultConfig,
} = dcp;

function customEntry(decision, overrides = {}) {
  return {
    type: "custom",
    id: overrides.id ?? "e-decision",
    parentId: overrides.parentId ?? null,
    timestamp: overrides.timestamp ?? new Date().toISOString(),
    customType: "dynamic-context-pruning:decision",
    data: decision,
  };
}

test("parseDecisionRecord round-trips a valid record and rejects malformed payloads", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "s",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r",
  });
  const parsed = parseDecisionRecord(JSON.parse(JSON.stringify(decision)));
  assert.deepEqual(parsed, decision);

  assert.equal(parseDecisionRecord(undefined), undefined);
  assert.equal(parseDecisionRecord(null), undefined);
  assert.equal(parseDecisionRecord({}), undefined);
  assert.equal(
    parseDecisionRecord({ ...decision, idempotencyKey: "s:nonsense:c1", kind: "nonsense" }),
    undefined,
  );
  assert.equal(
    parseDecisionRecord({ ...decision, correlation: { ...decision.correlation, type: "bogus" } }),
    undefined,
  );
});

test("decision identity must agree with the strategy, target kind and full call ID", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "read:1",
    kind: "tool_result_content",
    reason: "duplicate",
  });
  assert.equal(decision.idempotencyKey, "dedupe:tool_result_content:read:1");
  for (const change of [
    { strategyId: "manual" },
    { kind: "tool_call_input" },
    { correlation: { type: "toolCallId", toolCallId: "read:2" } },
    { idempotencyKey: "unrelated" },
  ]) {
    assert.equal(parseDecisionRecord({ ...decision, ...change }), undefined);
  }
});

test("a mismatched replay cannot undo a restore of an older decision without source", () => {
  const legacy = {
    idempotencyKey: "dedupe:tool_result_content:read:1",
    strategyId: "dedupe",
    kind: "tool_result_content",
    correlation: { type: "toolCallId", toolCallId: "read:1" },
    createdAt: "2026-01-01T00:00:00.000Z",
    reason: "duplicate",
  };
  const state = resolvePruneTombstoneState([
    customEntry(legacy),
    {
      type: "custom",
      customType: "dynamic-context-pruning:restore",
      data: dcp.buildRestoreRecord(legacy.idempotencyKey),
    },
    customEntry({ ...legacy, correlation: { type: "toolCallId", toolCallId: "other" } }),
  ]);
  assert.equal(state.activeDecisions.length, 0);
  assert.ok(state.restoredKeys.has(legacy.idempotencyKey));
  const saved = state.lastDecisionByKey.get(legacy.idempotencyKey);
  assert.equal(saved.source, "auto");
  assert.equal(saved.correlation.toolCallId, "read:1");
});

test("resolvePruneTombstoneState reconstructs active decisions from custom entries on a branch", () => {
  const decisionA = proposalToDecisionRecord({
    strategyId: "s",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r1",
  });
  const decisionB = proposalToDecisionRecord({
    strategyId: "s",
    toolCallId: "c2",
    kind: "tool_result_content",
    reason: "r2",
  });

  const entries = [
    {
      type: "message",
      id: "m1",
      parentId: null,
      timestamp: "t0",
      message: { role: "user", content: "hi", timestamp: 1 },
    },
    customEntry(decisionA, { id: "e1", parentId: "m1" }),
    customEntry(decisionB, { id: "e2", parentId: "e1" }),
  ];

  const state = resolvePruneTombstoneState(entries);
  assert.equal(state.activeDecisions.length, 2);
  assert.deepEqual(
    new Set(state.activeDecisions.map((d) => d.idempotencyKey)),
    new Set([decisionA.idempotencyKey, decisionB.idempotencyKey]),
  );
  assert.ok(state.activeIdempotencyKeys.has(decisionA.idempotencyKey));
  assert.ok(state.activeIdempotencyKeys.has(decisionB.idempotencyKey));
});

test("resolvePruneTombstoneState tolerates duplicate/replayed entries (idempotent rebuild)", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "s",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r1",
  });
  const entries = [
    customEntry(decision, { id: "e1" }),
    customEntry(decision, { id: "e2" }), // replayed/duplicated append
    customEntry(decision, { id: "e3" }),
  ];
  const state = resolvePruneTombstoneState(entries);
  assert.equal(
    state.activeDecisions.length,
    1,
    "duplicate idempotency keys must collapse to a single decision",
  );
});

test("resolvePruneTombstoneState ignores unrelated custom entries and malformed data", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "other-call",
    kind: "tool_result_content",
    reason: "duplicate",
  });
  const native = customEntry(decision, { id: "e1" });
  const state = resolvePruneTombstoneState([
    { ...native, customType: "some-other-extension:thing" },
    customEntry({ garbage: true }, { id: "e2", parentId: "e1" }),
  ]);
  assert.deepEqual(state, resolvePruneTombstoneState([]));
  assert.deepEqual(resolvePruneTombstoneState([native]).activeDecisions, [decision]);
});

test("rebuilt tombstone state feeds back into the pipeline and is not re-reported for appendEntry", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "s",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r1",
  });
  const entries = [customEntry(decision)];
  const state = resolvePruneTombstoneState(entries);

  const messages = [
    { role: "user", content: "hi", timestamp: 1 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }],
      timestamp: 2,
    },
    {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "bash",
      content: [{ type: "text", text: "x".repeat(50) }],
      isError: false,
      timestamp: 3,
    },
  ];

  // Recency protection is orthogonal to persistence/idempotency; disable it
  // here so this test only exercises the rebuild -> apply -> no-re-report path.
  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
  };
  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: state.activeDecisions,
    knownIdempotencyKeys: state.activeIdempotencyKeys,
  });

  assert.equal(
    result.newlyAppliedDecisions.length,
    0,
    "a decision rebuilt from persisted entries is already known",
  );
  assert.ok(
    result.messages[2].content[0].text.includes("pruned by"),
    "the persisted decision must still be applied to context",
  );
});
