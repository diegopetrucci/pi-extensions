import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createPruningMessages } from "./support/pruning-messages.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modulePath = path.join(repoRoot, "extensions/dynamic-context-pruning/index.ts");
const dcp = await import(pathToFileURL(modulePath).href);

const {
  defaultConfig,
  runDynamicContextPruningPipeline,
  estimateDecisionCharsSaved,
  proposalToDecisionRecord,
  buildManualPruneProposal,
} = dcp;

// ---------------------------------------------------------------------------
// thresholds.minCharsSaved enforcement (pe-qdzb): fresh AUTOMATIC proposals
// whose raw text savings (original text chars minus placeholder chars) fall
// below the configured floor are dropped BEFORE the net-benefit gate runs.
// Image-bearing tool-result candidates, manual decisions, and already-
// persisted/replayed decisions bypass the floor.
// ---------------------------------------------------------------------------

const { nextTs, userMsg, assistantToolCall, toolCallTurn, plainTurn } = createPruningMessages();

function imageToolResultMsg(toolCallId, toolName, timestamp) {
  return {
    role: "toolResult",
    toolCallId,
    toolName,
    content: [{ type: "image", data: "encoded-image", mimeType: "image/png" }],
    isError: false,
    timestamp,
  };
}

/** A fake strategy that proposes a fixed set of decisions, for precise control over inputs. */
function fakeStrategyProposing(proposals) {
  return { id: "test-strategy", propose: () => proposals };
}

function withFakeStrategy(t, proposals) {
  const strategy = fakeStrategyProposing(proposals);
  dcp.STRATEGIES.push(strategy);
  t.after(() => {
    const idx = dcp.STRATEGIES.indexOf(strategy);
    if (idx >= 0) dcp.STRATEGIES.splice(idx, 1);
  });
}

test("minCharsSaved: a fresh automatic proposal below the floor is dropped before the gate runs", (t) => {
  // Save tokens even though the character saving falls below the default floor.
  const messages = [
    ...toolCallTurn("call_1", "bash", { cmd: "ls" }, "x".repeat(120)),
    ...plainTurn("after"),
  ];
  withFakeStrategy(t, [
    {
      strategyId: "test-strategy",
      toolCallId: "call_1",
      kind: "tool_result_content",
      reason: "stale output",
    },
  ]);

  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
    // Gate mode "off" isolates this test to the pre-gate floor: if the floor
    // didn't drop the candidate, gate "off" would apply it unconditionally.
    gate: { ...defaultConfig().gate, mode: "off" },
  };

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });

  assert.equal(
    result.newlyAppliedDecisions.length,
    0,
    "below-floor candidate must never be applied",
  );
  assert.equal(result.gate.accepted.length, 0);
  assert.equal(
    result.gate.rejected.length,
    0,
    "a dropped-before-gate candidate must not even reach gate.rejected",
  );
  const c1Result = result.messages.find(
    (m) => m.role === "toolResult" && m.toolCallId === "call_1",
  );
  assert.equal(
    c1Result.content[0].text,
    "x".repeat(120),
    "unapplied proposal must leave content untouched",
  );
});

test("minCharsSaved: a fresh automatic proposal at/above the floor is kept and applied", (t) => {
  // 'x'.repeat(300) minus a short placeholder comfortably clears the default 200 floor.
  const messages = [
    ...toolCallTurn("call_1", "bash", { cmd: "ls" }, "x".repeat(300)),
    ...plainTurn("after"),
  ];
  withFakeStrategy(t, [
    {
      strategyId: "test-strategy",
      toolCallId: "call_1",
      kind: "tool_result_content",
      reason: "stale output",
    },
  ]);

  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
    gate: { ...defaultConfig().gate, mode: "off" },
  };

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });

  assert.equal(
    result.newlyAppliedDecisions.length,
    1,
    "at/above-floor candidate must survive the floor and be applied",
  );
  assert.equal(result.newlyAppliedDecisions[0].correlation.toolCallId, "call_1");
  const c1Result = result.messages.find(
    (m) => m.role === "toolResult" && m.toolCallId === "call_1",
  );
  assert.ok(c1Result.content[0].text.includes("pruned by"));
});

test("minCharsSaved: an image-only tool-result candidate bypasses the raw-text floor and reaches the gate", (t) => {
  const messages = [
    userMsg("turn for call_1"),
    assistantToolCall("call_1", "bash", { cmd: "screenshot" }),
    imageToolResultMsg("call_1", "bash", nextTs()),
    ...plainTurn("after"),
  ];
  const proposal = {
    strategyId: "test-strategy",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "stale image output",
  };
  withFakeStrategy(t, [proposal]);

  const decision = proposalToDecisionRecord(proposal);
  assert.equal(
    estimateDecisionCharsSaved(messages, decision),
    0,
    "images must not receive synthetic character savings",
  );

  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
    thresholds: { ...defaultConfig().thresholds, minCharsSaved: 1 },
    // Exercise the token gate without making this floor regression depend on
    // its current break-even threshold or provider-price tuning.
    gate: { ...defaultConfig().gate, mode: "always-apply" },
  };

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });

  assert.equal(result.gate.mode, "always-apply");
  assert.ok(
    result.gate.cost,
    "a computed gate cost proves the candidate reached token-gate evaluation",
  );
  assert.ok(
    result.gate.totalTokensRemoved > 0,
    "the existing token estimator must account for the image",
  );
  assert.equal(result.gate.accepted.length, 1);
  assert.equal(result.gate.accepted[0].correlation.toolCallId, "call_1");
  assert.equal(result.newlyAppliedDecisions.length, 1);
  const c1Result = result.messages.find(
    (m) => m.role === "toolResult" && m.toolCallId === "call_1",
  );
  assert.ok(c1Result.content[0].text.includes("pruned by"));
});

test("minCharsSaved: a manual decision bypasses the floor even with a tiny saving", (t) => {
  const messages = [
    ...toolCallTurn("call_1", "bash", { cmd: "ls" }, "x".repeat(10)),
    ...plainTurn("after"),
  ];
  // Manual proposals are never emitted by real strategies; a fake strategy
  // stands in for the /prune picker's `buildManualPruneProposal` here, same
  // pattern as the existing manual-bypass gate tests.
  withFakeStrategy(t, [buildManualPruneProposal("call_1")]);

  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
  };

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });

  assert.equal(
    result.newlyAppliedDecisions.length,
    1,
    "manual decisions must bypass the minCharsSaved floor",
  );
  assert.equal(result.newlyAppliedDecisions[0].source, "manual");
  const c1Result = result.messages.find(
    (m) => m.role === "toolResult" && m.toolCallId === "call_1",
  );
  assert.ok(c1Result.content[0].text.includes("pruned by"));
});

test("minCharsSaved: an already-persisted decision stays applied regardless of the floor", () => {
  const messages = [
    ...toolCallTurn("call_1", "bash", { cmd: "ls" }, "x".repeat(10)),
    ...toolCallTurn("call_2", "bash", { cmd: "ls" }, "second result"),
    ...plainTurn("after"),
  ];
  const persistedDecision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "duplicate call",
  });

  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
  };

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [persistedDecision],
    knownIdempotencyKeys: new Set([persistedDecision.idempotencyKey]),
  });

  // Already applied, not "newly" applied -- but it must remain applied in the output messages.
  assert.equal(result.newlyAppliedDecisions.length, 0);
  const c1Result = result.messages.find(
    (m) => m.role === "toolResult" && m.toolCallId === "call_1",
  );
  assert.ok(
    c1Result.content[0].text.includes("pruned by"),
    "a persisted decision must stay applied regardless of the floor",
  );
});

test("minCharsSaved: a positive saving passes at zero and at equality but fails one character above", (t) => {
  const text = "x".repeat(120);
  const messages = [...toolCallTurn("call_1", "bash", { cmd: "ls" }, text), ...plainTurn("after")];
  withFakeStrategy(t, [
    {
      strategyId: "test-strategy",
      toolCallId: "call_1",
      kind: "tool_result_content",
      reason: "stale output",
    },
  ]);

  function run(minCharsSaved) {
    const config = defaultConfig();
    config.protections.recentTurns = 0;
    config.thresholds.minCharsSaved = minCharsSaved;
    config.gate.mode = "off";
    return runDynamicContextPruningPipeline({
      messages,
      config,
      persistedDecisions: [],
      knownIdempotencyKeys: new Set(),
    });
  }

  const unfiltered = run(0);
  assert.equal(unfiltered.newlyAppliedDecisions.length, 1);
  assert.ok(unfiltered.gate.totalTokensRemoved > 0);
  const placeholder = unfiltered.messages.find((m) => m.role === "toolResult").content[0].text;
  const saved = text.length - placeholder.length;
  assert.ok(saved > 0 && saved < defaultConfig().thresholds.minCharsSaved);

  const equal = run(saved);
  assert.deepEqual(
    equal.gate.accepted.map((d) => d.correlation.toolCallId),
    ["call_1"],
  );
  assert.equal(equal.newlyAppliedDecisions.length, 1);

  const above = run(saved + 1);
  assert.deepEqual(above.gate.accepted, []);
  assert.deepEqual(above.gate.rejected, []);
  assert.deepEqual(above.newlyAppliedDecisions, []);
});

test("minCharsSaved: a below-floor candidate never contributes to the gate batch (earliest position / tail sizing)", (t) => {
  // call_1: a tiny below-floor candidate placed EARLY, with a huge amount of
  // filler content between it and call_2. If it were NOT filtered out
  // before the gate, it would drag the batch's `earliestPosition` far back
  // and inflate `tailTokensAfterEarliestChange` (and thus the cache-bust
  // penalty) enough to make the whole batch look uneconomical.
  // call_2: a large, above-floor candidate placed LATE, with only a small
  // tail after it -- cheap on its own.
  const messages = [...toolCallTurn("call_1", "bash", { cmd: "ls" }, "x".repeat(120))];
  for (let i = 0; i < 60; i++) messages.push(...plainTurn(`filler-${i}`));
  messages.push(...toolCallTurn("call_2", "bash", { cmd: "ls -la" }, "y".repeat(2000)));
  messages.push(...plainTurn("tail"));

  withFakeStrategy(t, [
    {
      strategyId: "test-strategy",
      toolCallId: "call_1",
      kind: "tool_result_content",
      reason: "stale output",
    },
    {
      strategyId: "test-strategy",
      toolCallId: "call_2",
      kind: "tool_result_content",
      reason: "stale output",
    },
  ]);

  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
    gate: { ...defaultConfig().gate, mode: "on" },
  };

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });

  // call_1 must never be applied (below floor) and call_2 (cheap, short
  // tail, above floor) must be accepted by the gate -- which would not
  // happen if call_1's far-earlier position were still dragging the batch's
  // earliestPosition/tail sizing down.
  assert.equal(result.newlyAppliedDecisions.length, 1);
  assert.equal(result.newlyAppliedDecisions[0].correlation.toolCallId, "call_2");
  assert.equal(result.gate.accepted.length, 1);
  assert.equal(result.gate.accepted[0].correlation.toolCallId, "call_2");

  const call2ResultIndex = result.messages.findIndex(
    (m) => m.role === "toolResult" && m.toolCallId === "call_2",
  );
  assert.equal(
    result.gate.earliestPosition,
    call2ResultIndex,
    "the gate batch earliest position must reflect only the surviving (above-floor) candidate",
  );

  const c1Result = result.messages.find(
    (m) => m.role === "toolResult" && m.toolCallId === "call_1",
  );
  assert.equal(
    c1Result.content[0].text,
    "x".repeat(120),
    "below-floor candidate must remain unpruned",
  );
});
