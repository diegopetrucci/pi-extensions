import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { spawnSync } from "./support/fixture-process.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modulePath = path.join(repoRoot, "extensions/dynamic-context-pruning/scripts/benchmark.mjs");
const bench = await import(pathToFileURL(modulePath).href);
const dcp = await import(
  pathToFileURL(path.join(repoRoot, "extensions/dynamic-context-pruning/index.ts")).href
);

const {
  parseArgs,
  parseSessionLines,
  resolveActiveBranch,
  classifyTurnState,
  replaySession,
  aggregateBySessionAndStrategy,
  sweepThreshold,
  deriveSweepCeiling,
  sweepThresholdWithAutoExpand,
  computeAggregate,
  runBenchmark,
  computeSimulatedRangeExclusions,
  identifySimulatedRanges,
  buildSimulatedCandidate,
  computeSimulatedAggregate,
} = bench;

const fixturesDir = path.join(repoRoot, "test/fixtures/dynamic-context-pruning");
const fixture = (name) => path.join(fixturesDir, name);

// ---------------------------------------------------------------------------
// CLI arg parsing
// ---------------------------------------------------------------------------

test("parseArgs applies defaults and parses options", () => {
  const args = parseArgs([]);
  assert.deepEqual(args.paths, []);
  assert.equal(args.limit, undefined);
  assert.deepEqual(args.ratios, [0.1]);
  assert.equal(args.json, false);
  assert.equal(args.help, false);
});

test("parseArgs parses --limit, --ratio (repeatable and comma-separated), --json, positional paths", () => {
  const args = parseArgs([
    "some/dir",
    "--limit",
    "3",
    "--ratio",
    "0.2,0.3",
    "--ratio",
    "0.5",
    "--json",
  ]);
  assert.deepEqual(args.paths, ["some/dir"]);
  assert.equal(args.limit, 3);
  assert.deepEqual(args.ratios, [0.2, 0.3, 0.5]);
  assert.equal(args.json, true);
});

test("parseArgs rejects invalid --limit/--ratio and unknown options", () => {
  assert.throws(() => parseArgs(["--limit", "0"]));
  assert.throws(() => parseArgs(["--limit", "nope"]));
  assert.throws(() => parseArgs(["--ratio", "1.5"]));
  assert.throws(() => parseArgs(["--ratio", "-1"]));
  assert.throws(() => parseArgs(["--bogus"]));
});

test("parseArgs parses --sweep-max (both forms) and defaults it to undefined", () => {
  assert.equal(parseArgs([]).sweepMax, undefined);
  assert.equal(parseArgs(["--sweep-max", "50"]).sweepMax, 50);
  assert.equal(parseArgs(["--sweep-max=75"]).sweepMax, 75);
  assert.throws(() => parseArgs(["--sweep-max", "0"]));
  assert.throws(() => parseArgs(["--sweep-max", "nope"]));
  assert.throws(() => parseArgs(["--sweep-max=0.1"]));
});

// ---------------------------------------------------------------------------
// Session parsing / active-branch replay
// ---------------------------------------------------------------------------

test("parseSessionLines skips the header and unparseable lines with warnings, keeps valid entries", () => {
  const originalError = console.error;
  const warnings = [];
  console.error = (message) => warnings.push(message);
  try {
    const raw = [
      '{"type":"session","version":3,"id":"s1","timestamp":"2026-01-01T00:00:00.000Z"}',
      "not json at all",
      '{"missingType": true}',
      '{"type":"message","id":"m1","parentId":null,"timestamp":"t","message":{"role":"user","content":"hi"}}',
      "",
    ].join("\n");
    const entries = parseSessionLines("test.jsonl", raw);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].id, "m1");
    assert.equal(warnings.length, 2);
    assert.match(warnings[0], /unparseable JSON/);
    assert.match(warnings[1], /missing a string "type"/);
  } finally {
    console.error = originalError;
  }
});

test("resolveActiveBranch follows the parentId chain from the last entry back to the root (tree-structured session)", () => {
  const entries = [
    { type: "message", id: "a", parentId: null, message: { role: "user", content: "1" } },
    {
      type: "message",
      id: "b",
      parentId: "a",
      message: { role: "assistant", content: [{ type: "text", text: "1" }] },
    },
    // A branch off of "a" that is NOT on the active path (not reachable from the last entry).
    {
      type: "message",
      id: "x",
      parentId: "a",
      message: { role: "user", content: "abandoned branch" },
    },
    { type: "message", id: "c", parentId: "b", message: { role: "user", content: "2" } },
    {
      type: "message",
      id: "d",
      parentId: "c",
      message: { role: "assistant", content: [{ type: "text", text: "2" }] },
    },
  ];
  const branch = resolveActiveBranch(entries);
  assert.deepEqual(
    branch.map((entry) => entry.id),
    ["a", "b", "c", "d"],
  );
});

test("resolveActiveBranch returns entries as-is for v1 (linear, no id/parentId) sessions", () => {
  const entries = [
    { type: "message", message: { role: "user", content: "1" } },
    { type: "message", message: { role: "assistant", content: [{ type: "text", text: "1" }] } },
  ];
  const branch = resolveActiveBranch(entries);
  assert.deepEqual(branch, entries);
});

// ---------------------------------------------------------------------------
// Turn-state classification
// ---------------------------------------------------------------------------

test("classifyTurnState uses the runtime-observable turn-START definition (pe-zy4s): idle iff the preceding relevant message is a user message", () => {
  const messages = [
    { role: "user", content: "go" },
    { role: "assistant", content: [{ type: "toolCall", id: "c1", name: "bash", arguments: {} }] }, // index 1: preceded by user -> idle (first call of turn)
    { role: "toolResult", toolCallId: "c1", toolName: "bash", content: [], isError: false },
    { role: "assistant", content: [{ type: "text", text: "done" }] }, // index 3: preceded by toolResult -> mid_loop
    { role: "user", content: "next" },
    { role: "assistant", content: [{ type: "text", text: "ack" }] }, // index 5: preceded by user -> idle (first call of turn)
  ];
  assert.equal(classifyTurnState(messages, 1), "idle");
  assert.equal(classifyTurnState(messages, 3), "mid_loop");
  assert.equal(classifyTurnState(messages, 5), "idle");
});

// ---------------------------------------------------------------------------
// End-to-end replay against fixtures
// ---------------------------------------------------------------------------

async function loadFixtureMessages(name) {
  const fs = await import("node:fs/promises");
  const raw = await fs.readFile(fixture(name), "utf8");
  const entries = parseSessionLines(name, raw);
  const branch = resolveActiveBranch(entries);
  return dcp.sessionEntriesToMessages(branch);
}

test("replaySession finds the dedupe candidate on duplicate-reads.jsonl with correct realized-benefit math", async () => {
  const messages = await loadFixtureMessages("duplicate-reads.jsonl");
  const result = replaySession("duplicate-reads.jsonl", messages, { ratios: [0.1] });

  const dedupeCandidates = result.candidates.filter((c) => c.strategyId === "dedupe");
  assert.equal(
    dedupeCandidates.length,
    1,
    "exactly one dedupe candidate (call_1 superseded by call_3)",
  );
  const candidate = dedupeCandidates[0];
  assert.equal(candidate.toolCallId, "call_1");
  assert.ok(candidate.tokensRemoved > 0);

  const r = candidate.byRatio[0.1];
  // realized net benefit = actualRemainingCalls * recurringSaving - penalty (NOTES-binding formula).
  const expected = candidate.actualRemainingCalls * r.recurringSaving - r.penalty;
  assert.ok(Math.abs(r.realizedNetBenefit - expected) < 1e-9);
  assert.equal(r.breakEvenCalls, r.penalty / r.recurringSaving);
});

test("replaySession finds the error-purge candidate on errored-call.jsonl", async () => {
  const messages = await loadFixtureMessages("errored-call.jsonl");
  // Explicit zero floor (pe-qdzb): this fixture's redacted-args saving is
  // small (well under the real default minCharsSaved=200), and this test is
  // about the error-purge strategy/pipeline wiring, not about the default
  // floor value, so isolate it from that floor here.
  const config = { ...dcp.normalizeConfig(undefined), thresholds: { minCharsSaved: 0 } };
  const result = replaySession("errored-call.jsonl", messages, { ratios: [0.1], config });
  const candidates = result.candidates.filter((c) => c.strategyId === "error-purge");
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].toolCallId, "call_err1");
});

test("replaySession finds the superseded-file-ops candidate on read-edit-read.jsonl", async () => {
  const messages = await loadFixtureMessages("read-edit-read.jsonl");
  const result = replaySession("read-edit-read.jsonl", messages, { ratios: [0.1] });
  const candidates = result.candidates.filter((c) => c.strategyId === "superseded-file-ops");
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].toolCallId, "call_r1");
});

test("replaySession records each distinct opportunity exactly once, at its earliest call boundary", async () => {
  const messages = await loadFixtureMessages("multi-turn.jsonl");
  const result = replaySession("multi-turn.jsonl", messages, { ratios: [0.1] });
  const byKey = new Map();
  for (const candidate of result.candidates) {
    const key = `${candidate.strategyId}:${candidate.toolCallId}`;
    assert.ok(
      !byKey.has(key),
      `candidate ${key} should only be recorded once across all call boundaries`,
    );
    byKey.set(key, candidate);
  }
  const first = byKey.get("dedupe:call_m1");
  assert.ok(first);
  assert.equal(first.boundaryMessageIndex, 15);
  assert.equal(first.actualRemainingCalls, 6);
});

test("replaySession is deterministic across repeated runs on the same fixture", async () => {
  const messages = await loadFixtureMessages("multi-turn.jsonl");
  const a = replaySession("multi-turn.jsonl", messages, { ratios: [0.1, 0.2] });
  const b = replaySession("multi-turn.jsonl", messages, { ratios: [0.1, 0.2] });
  assert.deepEqual(a, b);
});

// Use the runtime as the reference, including its persistence across calls.
function liveBatches(messages, config, ratio, thresholds = config.gate.breakEvenThresholdByState) {
  const persistedDecisions = [];
  const knownIdempotencyKeys = new Set();
  const batches = [];
  let remaining = messages.filter((m) => m.role === "assistant").length;
  for (const [index, message] of messages.entries()) {
    if (message.role !== "assistant") continue;
    const prefix = messages.slice(0, index);
    const result = dcp.runDynamicContextPruningPipeline({
      config: {
        ...config,
        gate: { ...config.gate, cachedPriceRatio: ratio, breakEvenThresholdByState: thresholds },
      },
      messages: prefix,
      persistedDecisions,
      knownIdempotencyKeys,
      agentState: dcp.classifyAgentStateFromMessages(prefix),
    });
    if (result.gate.cost) {
      const { penalty, recurringSaving } = result.gate.cost;
      batches.push({
        ...result.gate,
        index,
        remaining,
        net: remaining * recurringSaving - penalty,
      });
    }
    for (const decision of result.newlyAppliedDecisions) {
      persistedDecisions.push(decision);
      knownIdempotencyKeys.add(decision.idempotencyKey);
    }
    remaining--;
  }
  return batches;
}

function batchMessages() {
  return [
    userMsg("go"),
    toolCallMsg("old-a", "lookup", { id: 1 }),
    toolResultMsg("old-a", "lookup", tokensOfText(425)),
    toolCallMsg("old-b", "read", { path: "b" }),
    toolResultMsg("old-b", "read", tokensOfText(425)),
    toolCallMsg("new-a", "lookup", { id: 1 }),
    toolResultMsg("new-a", "lookup", tokensOfText(320)),
    toolCallMsg("new-b", "edit", { path: "b" }),
    toolResultMsg("new-b", "edit", "ok"),
    userMsg("again"),
    assistantTextMsg("ok"),
  ];
}

test("the default gate prices a mixed-strategy batch once and accepts it together", () => {
  const config = dcp.normalizeConfig({ protections: { recentTurns: 1 } });
  const messages = batchMessages();
  const [live] = liveBatches(messages, config, 0.1);
  assert.equal(live.accepted.length, 2);
  const result = replaySession("batch", messages, { config, ratios: [0.1] });
  assert.equal(result.candidates.length, 2);
  for (const candidate of result.candidates) {
    const row = candidate.byRatio[0.1];
    assert.equal(row.gatedAcceptedDefault, true);
    assert.equal(row.breakEvenCalls, live.cost.breakEvenCalls);
  }
  const totals = Object.values(aggregateBySessionAndStrategy(result, 0.1));
  assert.equal(totals.length, 2);
  assert.ok(
    Math.abs(totals.reduce((sum, a) => sum + a.totalPenalty, 0) - live.cost.penalty) < 1e-9,
  );
  assert.ok(
    Math.abs(totals.reduce((sum, a) => sum + a.totalRealizedNetBenefit, 0) - live.net) < 1e-9,
  );
});

test("rejected targets retry with later proposals per ratio and per swept threshold", () => {
  const config = dcp.normalizeConfig({ protections: { recentTurns: 0 } });
  const messages = batchMessages();
  // The first opportunity is mid-loop. The next batch at turn start can include both targets.
  const [early, late] = liveBatches(messages, config, 0.1);
  assert.equal(early.rejected.length, 1);
  assert.equal(late.accepted.length, 2);
  const ratios = [0.1, 1, 0];
  const result = replaySession("retry", messages, { config, ratios });
  const first = result.candidates.find((c) => c.toolCallId === "old-a");
  assert.equal(first.byRatio[0.1].gatedAcceptedDefault, true);
  assert.equal(first.byRatio[0.1].boundaryMessageIndex, late.index);
  assert.equal(first.byRatio[0.1].actualRemainingCalls, late.remaining);
  assert.equal(first.byRatio[1].boundaryMessageIndex, early.index);
  assert.equal(first.byRatio[0].gatedAcceptedDefault, false);
  const rejected = aggregateBySessionAndStrategy(result, 0);
  assert.equal(rejected.dedupe.totalPenalty, 0);
  assert.equal(rejected.dedupe.totalRealizedNetBenefit, 0);

  const aggregate = computeAggregate([result], ratios, { sweepMax: 32 });
  for (const [policy, sweep] of Object.entries(aggregate.thresholdSweepByRatio[0.1])) {
    for (const { threshold, total } of sweep.curve) {
      const settings = { ...config.gate.breakEvenThresholdByState };
      if (policy !== "idle") settings.mid_loop = threshold;
      if (policy !== "mid_loop") settings.idle = threshold;
      const expected = liveBatches(messages, config, 0.1, settings)
        .filter((batch) => batch.accepted.length)
        .reduce((sum, batch) => sum + batch.net, 0);
      assert.ok(
        Math.abs(expected - total) < 1e-9,
        `${policy} at T=${threshold}: expected ${expected}, got ${total}`,
      );
    }
  }
});

// ---------------------------------------------------------------------------
// Aggregation / threshold sweep
// ---------------------------------------------------------------------------

test("a later strategy can claim a previously rejected target but never claim an accepted target twice", () => {
  const config = dcp.normalizeConfig({ protections: { recentTurns: 0 } });
  const messages = [
    userMsg("go"),
    toolCallMsg("old", "read", { path: "a" }),
    toolResultMsg("old", "read", tokensOfText(400)),
    toolCallMsg("change", "edit", { path: "a" }),
    toolResultMsg("change", "edit", "ok"),
    toolCallMsg("again", "read", { path: "a" }),
    toolResultMsg("again", "read", "latest"),
    userMsg("continue"),
    assistantTextMsg("ok"),
  ];
  const result = replaySession("changed", messages, { config, ratios: [0.1, 1] });
  assert.equal(result.candidates.length, 1);
  const [candidate] = result.candidates;
  assert.equal(candidate.strategyId, "superseded-file-ops");
  assert.equal(candidate.byRatio[0.1].strategyId, "dedupe");
  assert.equal(candidate.byRatio[1].strategyId, "superseded-file-ops");
  assert.equal(aggregateBySessionAndStrategy(result, 0.1).dedupe.gatedAcceptedCount, 1);
  const live = liveBatches(messages, config, 1);
  assert.equal(live.length, 1);
  assert.equal(
    computeAggregate([result], [1]).thresholdSweepByRatio[1].overall.totalAtRecommended,
    live[0].net,
  );
});

test("aggregateBySessionAndStrategy folds both targets using the selected ratio's strategy and savings", () => {
  const candidates = [
    {
      toolCallId: "first",
      strategyId: "superseded-file-ops",
      tokensRemoved: 75,
      byRatio: { 0.1: { strategyId: "dedupe", tokensRemoved: 100, gatedAcceptedDefault: false } },
    },
    {
      toolCallId: "second",
      strategyId: "dedupe",
      tokensRemoved: 40,
      byRatio: { 0.1: { gatedAcceptedDefault: false } },
    },
  ];
  const byStrategy = aggregateBySessionAndStrategy({ candidates }, 0.1);
  assert.deepEqual(Object.keys(byStrategy), ["dedupe"]);
  assert.equal(byStrategy.dedupe.candidateCount, 2);
  assert.equal(byStrategy.dedupe.totalTokensRemoved, 100 + 40);
});

test("sweepThreshold is deterministic and picks the smallest T on ties", () => {
  const candidates = [
    { byRatio: { 0.1: { breakEvenCalls: 2, realizedNetBenefit: 5 } } },
    { byRatio: { 0.1: { breakEvenCalls: 10, realizedNetBenefit: -3 } } },
  ];
  const sweepA = sweepThreshold(candidates, 0.1, 30);
  const sweepB = sweepThreshold(candidates, 0.1, 30);
  assert.deepEqual(sweepA, sweepB);
  // T=2..9 accepts only the first (net +5); T>=10 also accepts the second (net +5-3=2); best is T=2..9, smallest is 2.
  assert.equal(sweepA.recommended, 2);
  assert.equal(sweepA.totalAtRecommended, 5);
});

test("sweepThreshold treats Infinity breakEvenCalls as never accepted", () => {
  const candidates = [{ byRatio: { 0.1: { breakEvenCalls: Infinity, realizedNetBenefit: 100 } } }];
  const sweep = sweepThreshold(candidates, 0.1, 30);
  assert.equal(sweep.totalAtRecommended, 0);
});

// ---------------------------------------------------------------------------
// Auto-expanding threshold sweep (pe-7oej)
// ---------------------------------------------------------------------------

/** One candidate per integer breakEvenCalls in [from, to], each contributing +1 net benefit at its threshold. */
function stepCandidates(ratio, values) {
  return values.map((breakEvenCalls) => ({
    byRatio: { [ratio]: { breakEvenCalls, realizedNetBenefit: 1 } },
  }));
}

test("sweepThreshold on a corpus that never pins to 30 matches sweepThresholdWithAutoExpand (back-compat)", () => {
  const candidates = [
    { byRatio: { 0.1: { breakEvenCalls: 2, realizedNetBenefit: 5 } } },
    { byRatio: { 0.1: { breakEvenCalls: 10, realizedNetBenefit: -3 } } },
  ];
  const base = sweepThreshold(candidates, 0.1, 30);
  const expanded = sweepThresholdWithAutoExpand(candidates, 0.1);
  assert.equal(expanded.recommended, base.recommended);
  assert.equal(expanded.totalAtRecommended, base.totalAtRecommended);
  assert.deepEqual(expanded.curve, base.curve);
  assert.equal(expanded.maxTested, 30);
  assert.equal(expanded.boundaryPinned, false);
});

test("deriveSweepCeiling derives from the max finite breakEvenCalls, floors at 30, caps at 500", () => {
  assert.equal(
    deriveSweepCeiling(stepCandidates(0.1, [1, 5, 10]), 0.1),
    30,
    "small corpus floors at the historical default",
  );
  assert.equal(deriveSweepCeiling(stepCandidates(0.1, [1, 45]), 0.1), 45);
  assert.equal(
    deriveSweepCeiling(stepCandidates(0.1, [1, 10000]), 0.1),
    500,
    "runaway corpus is clamped at the HARD_SWEEP_CEILING",
  );
});

test("sweepThresholdWithAutoExpand auto-expands past 30 to find a strictly-interior argmax beyond the historical cap", () => {
  // Candidates at breakEvenCalls=1..30 (boundary-pinned within the first window) plus one more
  // at 35 that pushes the true optimum past 30, plus a zero-benefit candidate at 50 that only
  // stretches the corpus-derived ceiling so the true (35) optimum has headroom to land strictly
  // interior to the expanded window, rather than exactly on the derived ceiling itself.
  const candidates = stepCandidates(
    0.1,
    [...Array(30).keys()].map((i) => i + 1),
  )
    .concat(stepCandidates(0.1, [35]))
    .concat([{ byRatio: { 0.1: { breakEvenCalls: 50, realizedNetBenefit: 0 } } }]);

  // Sanity check: the fixed-max sweep at 30 is boundary-pinned (this is the bug pe-7oej fixes).
  const fixed = sweepThreshold(candidates, 0.1, 30);
  assert.equal(fixed.recommended, 30);

  const expanded = sweepThresholdWithAutoExpand(candidates, 0.1);
  assert.equal(
    expanded.recommended,
    35,
    "auto-expand finds the true argmax beyond the historical cap",
  );
  assert.equal(expanded.totalAtRecommended, 31);
  assert.ok(expanded.recommended < expanded.maxTested, "argmax must be strictly interior");
  assert.equal(expanded.boundaryPinned, false);
});

test("sweepThresholdWithAutoExpand flags boundary-pinned when the ceiling truncates the true optimum", () => {
  // True optimum is at breakEvenCalls=100, but this corpus is deliberately capped by an
  // explicit low --sweep-max, which must override the (higher) corpus-derived ceiling.
  const candidates = stepCandidates(
    0.1,
    [...Array(100).keys()].map((i) => i + 1),
  );
  const expanded = sweepThresholdWithAutoExpand(candidates, 0.1, { sweepMax: 50 });
  assert.equal(expanded.maxTested, 50, "--sweep-max is respected as an explicit ceiling");
  assert.equal(
    expanded.recommended,
    50,
    "recommendation is pinned to the ceiling, not the true (higher) optimum",
  );
  assert.equal(
    expanded.boundaryPinned,
    true,
    "boundary-pinned marker must be set when truncated by the ceiling",
  );
});

test("sweepThresholdWithAutoExpand respects an explicit --sweep-max even when lower than the historical default of 30", () => {
  const candidates = stepCandidates(0.1, [1, 5, 10, 20]);
  const expanded = sweepThresholdWithAutoExpand(candidates, 0.1, { sweepMax: 10 });
  assert.equal(expanded.maxTested, 10);
  assert.equal(expanded.recommended, 10);
  assert.equal(expanded.boundaryPinned, true);
});

test("the sweep searches beyond a flat early winner and respects explicit ceilings", () => {
  const candidates = stepCandidates(0.1, [2, 35]);
  const result = sweepThresholdWithAutoExpand(candidates, 0.1);
  assert.equal(result.recommended, 35);
  assert.equal(result.totalAtRecommended, 2);
  assert.deepEqual(result.curve, sweepThreshold(candidates, 0.1, 35).curve);

  const limited = sweepThresholdWithAutoExpand(candidates, 0.1, { sweepMax: 33 });
  assert.equal(limited.maxTested, 33);
  assert.equal(limited.recommended, 2);
  assert.equal(limited.totalAtRecommended, 1);
});

test("large explicit sweeps include fractional break-even changes without expanding flat spans", () => {
  const candidates = stepCandidates(0.1, [2, 512.25, Infinity]);
  const sweep = sweepThresholdWithAutoExpand(candidates, 0.1, { sweepMax: 1_000_000 });
  assert.equal(sweep.recommended, 513);
  assert.deepEqual(sweep.curve.at(-1), { threshold: 1_000_000, total: 2 });
  assert.ok(sweep.curve.length <= 502);
});

test("computeAggregate reports overall/mid_loop/idle threshold sweeps and a remaining-calls distribution", async () => {
  const messages = await loadFixtureMessages("multi-turn.jsonl");
  const result = replaySession("multi-turn.jsonl", messages, { ratios: [0.1] });
  const aggregate = computeAggregate([result], [0.1]);
  assert.equal(aggregate.candidateCount, result.candidates.length);
  assert.ok("overall" in aggregate.thresholdSweepByRatio[0.1]);
  assert.ok("mid_loop" in aggregate.thresholdSweepByRatio[0.1]);
  assert.ok("idle" in aggregate.thresholdSweepByRatio[0.1]);
  assert.equal(aggregate.distribution.count, result.candidates.length);
  if (result.candidates.length > 0) {
    assert.ok(typeof aggregate.distribution.p50 === "number");
    assert.ok(typeof aggregate.distribution.p90 === "number");
  }
});

test("computeAggregate extends each threshold-sweep entry with maxTested/boundaryPinned while keeping existing keys stable", async () => {
  const messages = await loadFixtureMessages("multi-turn.jsonl");
  const result = replaySession("multi-turn.jsonl", messages, { ratios: [0.1] });
  const aggregate = computeAggregate([result], [0.1]);
  for (const key of ["overall", "mid_loop", "idle"]) {
    const entry = aggregate.thresholdSweepByRatio[0.1][key];
    assert.equal(
      typeof entry.recommended,
      "number",
      `${key}.recommended (existing key) must stay present`,
    );
    assert.equal(
      typeof entry.totalAtRecommended,
      "number",
      `${key}.totalAtRecommended (existing key) must stay present`,
    );
    assert.ok(Array.isArray(entry.curve), `${key}.curve (existing key) must stay present`);
    assert.equal(typeof entry.maxTested, "number", `${key}.maxTested (new key) must be exposed`);
    assert.equal(
      typeof entry.boundaryPinned,
      "boolean",
      `${key}.boundaryPinned (new key) must be exposed`,
    );
  }
});

test("computeAggregate threads an explicit sweepMax down into every ratio/turn-state sweep", () => {
  const candidates = [
    // Chosen so it is only accepted exactly at the --sweep-max ceiling (5), forcing a real
    // boundary-pinned result rather than a trivial tie at threshold=1.
    {
      turnState: "idle",
      byRatio: {
        0.1: { breakEvenCalls: 5, realizedNetBenefit: 1 },
        0.25: { breakEvenCalls: 2, realizedNetBenefit: 3 },
      },
    },
  ];
  const sessionResult = { sessionFile: "synthetic", assistantCallCount: 1, candidates };
  const ratios = [0.1, 0.25];
  const aggregate = computeAggregate([sessionResult], ratios, { sweepMax: 5 });
  for (const ratio of ratios) {
    for (const policy of ["overall", "idle", "mid_loop"]) {
      assert.equal(
        aggregate.thresholdSweepByRatio[ratio][policy].maxTested,
        5,
        `${ratio} ${policy}`,
      );
    }
  }
  assert.equal(aggregate.thresholdSweepByRatio[0.1].overall.boundaryPinned, true);
});

// ---------------------------------------------------------------------------
// runBenchmark (full harness entry point) + JSON shape
// ---------------------------------------------------------------------------

async function writeSession(t, entries, header = {}) {
  const dir = await mkdtemp(path.join(tmpdir(), "dcp-benchmark-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, "test.jsonl");
  const lines = [{ type: "session", version: 3, ...header }, ...entries];
  await writeFile(file, lines.map((entry) => JSON.stringify(entry)).join("\n"));
  return file;
}

test("the CLI fails without recommendations when all session files lack calls", async (t) => {
  const headerOnly = await writeSession(t, []);
  const result = spawnSync(process.execPath, [modulePath, headerOnly, "--json"], {
    encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /no usable sessions/i);
  assert.equal(result.stdout, "");

  const userOnly = await writeSession(t, [{ type: "message", message: userMsg("go") }]);
  const skipped = await runBenchmark({ paths: [userOnly], ratios: [0.1] });
  assert.equal(skipped.sessionResults.length, 0);
  assert.equal(skipped.aggregate, undefined);
});

test("a malformed assistant cannot abort later session replay or compression", async (t) => {
  const invalid = await writeSession(t, [
    { type: "message", message: { role: "assistant", content: [null] } },
    { type: "message", message: assistantTextMsg("next") },
  ]);
  const valid = fixture("range-compression.jsonl");
  const result = await runBenchmark({
    paths: [invalid, valid],
    ratios: [0.1],
    simulateCompression: true,
    simMinRangeTokens: 500,
  });
  assert.deepEqual(result.sessionFiles, [invalid, valid]);
  assert.deepEqual(
    result.sessionResults.map((s) => s.sessionFile),
    [valid],
  );
  assert.ok(result.simulated.rangeCount > 0);
});

test("the harness resolves relative file operations in the session cwd", async (t) => {
  const messages = [
    userMsg("read"),
    toolCallMsg("r", "read", { path: "a" }),
    toolResultMsg("r", "read", tokensOfText(400)),
    toolCallMsg("e", "edit", { path: "/repo/a" }),
    toolResultMsg("e", "edit", "ok"),
    ...buildRangeFixtureMessages({ turns: 0 }),
  ];
  const entries = messages.map((message) => ({ type: "message", message }));
  const same = await writeSession(t, entries, { cwd: "/repo" });
  const different = await writeSession(t, entries, { cwd: "/other" });
  const { sessionResults } = await runBenchmark({ paths: [same, different], ratios: [0.1] });
  assert.deepEqual(
    sessionResults.map((s) => s.candidates.map((c) => c.toolCallId)),
    [["r"], []],
  );
});

test("only active compactions or context edits disqualify a session from both replay modes", async (t) => {
  const entries = buildRangeFixtureMessages({ turns: 1 }).map((message, index) => ({
    type: "message",
    message,
    id: String(index),
    parentId: index ? String(index - 1) : null,
  }));
  const edit = {
    type: "context_edit",
    id: "edit",
    parentId: entries.at(-1).id,
    targetId: "2",
    replacement: null,
  };
  const compact = {
    type: "compaction",
    id: "compact",
    parentId: entries.at(-1).id,
    firstKeptEntryId: "4",
  };
  const edited = await writeSession(t, [...entries, edit]);
  const compacted = await writeSession(t, [...entries, compact]);
  const valid = await writeSession(t, [
    ...entries,
    edit,
    { id: "last", parentId: entries.at(-1).id, type: "message", message: assistantTextMsg("ok") },
  ]);
  const result = await runBenchmark({
    paths: [edited, compacted, valid],
    ratios: [0.1],
    simulateCompression: true,
    simMinRangeTokens: 100,
  });
  assert.deepEqual(
    result.sessionResults.map((s) => s.sessionFile),
    [valid],
  );
  assert.equal(result.simulated.rangeCount, 1);
});

test("runBenchmark processes all fixture sessions and produces the documented JSON shape", async () => {
  const { sessionFiles, sessionResults, aggregate, ratios } = await runBenchmark({
    paths: [fixturesDir],
    ratios: [0.1],
  });
  assert.equal(sessionFiles.length, 5);
  assert.equal(sessionResults.length, 5);
  assert.deepEqual(ratios, [0.1]);

  for (const session of sessionResults) {
    assert.equal(typeof session.sessionFile, "string");
    assert.equal(typeof session.assistantCallCount, "number");
    assert.ok(Array.isArray(session.candidates));
  }

  assert.equal(typeof aggregate.candidateCount, "number");
  assert.equal(typeof aggregate.byStrategy, "object");
  assert.equal(typeof aggregate.distribution, "object");
  assert.equal(typeof aggregate.thresholdSweepByRatio, "object");
});

test("CLI JSON preserves deterministic fields when compression simulation is enabled", () => {
  function readReport(...extraArgs) {
    const result = spawnSync(
      process.execPath,
      [modulePath, fixturesDir, "--json", "--ratio", "0.1,0.25", ...extraArgs],
      { encoding: "utf8" },
    );
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const { generatedAt, ...report } = JSON.parse(result.stdout);
    assert.ok(Number.isFinite(Date.parse(generatedAt)));
    assert.deepEqual(report.ratios, [0.1, 0.25]);
    assert.ok(Array.isArray(report.sessions));
    assert.equal(report.sessions.length, 5);
    assert.ok(report.aggregate.candidateCount > 0);
    return report;
  }

  const baseline = readReport();
  assert.equal("simulated" in baseline, false);
  for (const session of baseline.sessions) assert.equal("simulatedRanges" in session, false);

  const simulation = readReport("--simulate-compression", "--sim-min-range-tokens", "100");
  assert.ok(simulation.simulated.rangeCount > 0);
  delete simulation.simulated;
  for (const session of simulation.sessions) {
    assert.ok(Array.isArray(session.simulatedRanges));
    delete session.simulatedRanges;
  }
  assert.deepEqual(simulation, baseline);
});

test("runBenchmark leaves existing top-level keys byte-stable when --simulate-compression is absent", async () => {
  const withoutSim = await runBenchmark({ paths: [fixturesDir], ratios: [0.1] });
  assert.equal("simulated" in withoutSim, false);
  for (const session of withoutSim.sessionResults) {
    assert.equal("simulatedRanges" in session, false);
  }
});

test("runBenchmark respects --limit", async () => {
  const { sessionFiles } = await runBenchmark({ paths: [fixturesDir], limit: 2, ratios: [0.1] });
  assert.equal(sessionFiles.length, 2);
});

test("runBenchmark threads sweepMax through to the aggregate threshold sweep", async () => {
  const { aggregate } = await runBenchmark({ paths: [fixturesDir], ratios: [0.1], sweepMax: 3 });
  assert.equal(aggregate.thresholdSweepByRatio[0.1].overall.maxTested, 3);
});

test("runBenchmark is read-only: fixture files are byte-for-byte unchanged after a run", async () => {
  const fs = await import("node:fs/promises");
  const before = new Map();
  for (const name of [
    "duplicate-reads.jsonl",
    "errored-call.jsonl",
    "read-edit-read.jsonl",
    "multi-turn.jsonl",
    "range-compression.jsonl",
  ]) {
    before.set(name, await fs.readFile(fixture(name), "utf8"));
  }
  await runBenchmark({ paths: [fixturesDir], ratios: [0.1] });
  for (const [name, contentBefore] of before) {
    const contentAfter = await fs.readFile(fixture(name), "utf8");
    assert.equal(
      contentAfter,
      contentBefore,
      `${name} must not be modified by the read-only benchmark harness`,
    );
  }
});

// ---------------------------------------------------------------------------
// Compression-simulation mode (pe-ckbd)
// ---------------------------------------------------------------------------

test("parseArgs parses --simulate-compression and --sim-* knobs, with sane defaults", () => {
  const defaults = parseArgs([]);
  assert.equal(defaults.simulateCompression, false);
  assert.deepEqual(defaults.simSummaryFractions, [0.15]);
  assert.equal(defaults.simSummaryMinTokens, undefined);
  assert.equal(defaults.simSummarizerCostMult, undefined);
  assert.equal(defaults.simMinRangeTokens, undefined);

  const args = parseArgs([
    "--simulate-compression",
    "--sim-summary-fraction",
    "0.1,0.15",
    "--sim-summary-fraction",
    "0.3",
    "--sim-summary-min-tokens",
    "150",
    "--sim-summarizer-cost-mult",
    "2",
    "--sim-min-range-tokens",
    "500",
  ]);
  assert.equal(args.simulateCompression, true);
  assert.deepEqual(args.simSummaryFractions, [0.1, 0.15, 0.3]);
  assert.equal(args.simSummaryMinTokens, 150);
  assert.equal(args.simSummarizerCostMult, 2);
  assert.equal(args.simMinRangeTokens, 500);
});

test("parseArgs rejects invalid --sim-* option values", () => {
  assert.throws(() => parseArgs(["--sim-summary-fraction", "0"]));
  assert.throws(() => parseArgs(["--sim-summary-fraction", "1.5"]));
  assert.throws(() => parseArgs(["--sim-summary-min-tokens", "-1"]));
  assert.throws(() => parseArgs(["--sim-summarizer-cost-mult", "nope"]));
  assert.throws(() => parseArgs(["--sim-min-range-tokens", "-5"]));
});

// --- Synthetic message builders (mirror the fixture-file message shapes) ---

function userMsg(text) {
  return { role: "user", content: text };
}
function toolCallMsg(id, name, args) {
  return { role: "assistant", content: [{ type: "toolCall", id, name, arguments: args }] };
}
function toolResultMsg(id, name, text, isError = false) {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName: name,
    content: [{ type: "text", text }],
    isError,
  };
}
function assistantTextMsg(text) {
  return { role: "assistant", content: [{ type: "text", text }] };
}
/** ~4 chars/token estimator (matches estimateTokensForText); returns text of the given approx token size. */
function tokensOfText(tokens) {
  return "x".repeat(tokens * 4);
}

test("computeSimulatedRangeExclusions excludes a protected-tool-name toolResult (and its paired toolCall)", () => {
  const messages = [
    userMsg("go"),
    toolCallMsg("c1", "todo", { items: [] }), // "todo" is a default-protected tool name
    toolResultMsg("c1", "todo", "ok"),
    assistantTextMsg("done"),
  ];
  const pairIndex = dcp.buildToolCallPairIndex(messages);
  const protections = dcp.normalizeConfig(undefined).protections;
  const excluded = computeSimulatedRangeExclusions(messages, pairIndex, protections);
  assert.deepEqual(excluded, [false, true, true, false]);
});

test("computeSimulatedRangeExclusions excludes a protected-path toolResult (and its paired toolCall)", () => {
  const messages = [
    userMsg("go"),
    toolCallMsg("c1", "read", { path: ".env" }),
    toolResultMsg("c1", "read", "SECRET=1"),
    assistantTextMsg("done"),
  ];
  const pairIndex = dcp.buildToolCallPairIndex(messages);
  const protections = dcp.normalizeConfig(undefined).protections;
  const excluded = computeSimulatedRangeExclusions(messages, pairIndex, protections);
  assert.deepEqual(excluded, [false, true, true, false]);
});

function mixedToolTurn() {
  const assistant = toolCallMsg("protected", "todo", { items: [] });
  assistant.content.push(...toolCallMsg("other", "lookup", {}).content);
  return [
    userMsg("go"),
    assistant,
    toolResultMsg("protected", "todo", "ok"),
    toolResultMsg("other", "lookup", tokensOfText(200)),
    assistantTextMsg("done"),
  ];
}

test("computeSimulatedRangeExclusions propagates a protected assistant to both tool results", () => {
  const messages = mixedToolTurn();
  const pairIndex = dcp.buildToolCallPairIndex(messages);
  const protections = { toolNames: ["todo"], pathGlobs: [], recentTurns: 4 };
  const excluded = computeSimulatedRangeExclusions(messages, pairIndex, protections);
  assert.deepEqual(excluded, [false, true, true, true, false]);
});

test("computeSimulatedRangeExclusions leaves unprotected messages untouched", () => {
  const messages = [
    userMsg("go"),
    toolCallMsg("c1", "read", { path: "a.txt" }),
    toolResultMsg("c1", "read", "hi"),
    assistantTextMsg("done"),
  ];
  const pairIndex = dcp.buildToolCallPairIndex(messages);
  const protections = dcp.normalizeConfig(undefined).protections;
  const excluded = computeSimulatedRangeExclusions(messages, pairIndex, protections);
  assert.deepEqual(excluded, [false, false, false, false]);
});

test("simulated ranges protect nested paths and every occurrence of ambiguous IDs", () => {
  const nested = { files: [{ path: ".env" }] };
  const messages = [
    toolCallMsg("x", "lookup", nested),
    toolResultMsg("x", "lookup", "one"),
    toolCallMsg("x", "lookup", {}),
    toolResultMsg("x", "lookup", "two"),
    toolCallMsg("y", "lookup", nested),
    toolResultMsg("y", "lookup", "three"),
  ];
  const exclusions = computeSimulatedRangeExclusions(
    messages,
    dcp.buildToolCallPairIndex(messages),
    dcp.defaultConfig().protections,
  );
  assert.deepEqual(exclusions, [true, true, true, true, true, true]);
});

test("the harness skips ambiguous calls and never proposes nested protected data", async (t) => {
  const messages = [
    userMsg("run"),
    toolCallMsg("x", "lookup", { files: [{ path: ".env" }] }),
    toolResultMsg("x", "lookup", tokensOfText(400)),
    toolCallMsg("y", "lookup", { files: [{ path: ".env" }] }),
    toolResultMsg("y", "lookup", "two"),
    ...buildRangeFixtureMessages({ turns: 0 }),
  ];
  const entries = messages.map((message) => ({ type: "message", message }));
  const protectedFile = await writeSession(t, entries);
  const ambiguous = await writeSession(t, [...entries, entries[1]]);
  const result = await runBenchmark({ paths: [ambiguous, protectedFile], ratios: [0.1] });
  assert.deepEqual(
    result.sessionResults.map((s) => s.sessionFile),
    [protectedFile],
  );
  assert.equal(result.aggregate.candidateCount, 0);
});

/** Build a session: N "old" turns each with a sizeable tool read, then `fillerTurns` small trailing turns. */
function buildRangeFixtureMessages({
  turns,
  fillerTurns = 4,
  protectedTurnIndex,
  tokensPerTurn = 300,
}) {
  const messages = [];
  for (let t = 0; t < turns; t++) {
    if (t === protectedTurnIndex) {
      messages.push(userMsg(`turn${t}`));
      messages.push(toolCallMsg(`c${t}`, "read", { path: ".env" }));
      messages.push(toolResultMsg(`c${t}`, "read", "SECRET=1"));
      messages.push(assistantTextMsg(`done${t}`));
    } else {
      messages.push(userMsg(`turn${t}`));
      messages.push(toolCallMsg(`c${t}`, "read", { path: `f${t}.txt` }));
      messages.push(toolResultMsg(`c${t}`, "read", tokensOfText(tokensPerTurn)));
      messages.push(assistantTextMsg(`done${t}`));
    }
  }
  for (let f = 0; f < fillerTurns; f++) {
    messages.push(userMsg(`filler${f}`));
    messages.push(assistantTextMsg(`ack${f}`));
  }
  return messages;
}

test("identifySimulatedRanges respects recency: nothing is ever proposed inside the last recentTurns turns", () => {
  // 2 old turns + 4 filler turns (recentTurns default is 4) => the 2 old turns are exactly the
  // recency boundary; with a low floor they should be identified, but no filler-turn content ever is.
  const messages = buildRangeFixtureMessages({ turns: 2, fillerTurns: 4, tokensPerTurn: 300 });
  const config = dcp.normalizeConfig(undefined);
  const ranges = identifySimulatedRanges("fixture", messages, { config, minRangeTokens: 100 });
  assert.ok(ranges.length > 0);
  for (const range of ranges) {
    assert.ok(
      range.rangeEnd <= 8,
      "ranges must never reach into the 4 filler (recent) turns (indices 8+)",
    );
  }
});

test("identifySimulatedRanges: a protected message splits a range into two non-overlapping halves", () => {
  const messages = buildRangeFixtureMessages({
    turns: 5,
    fillerTurns: 4,
    protectedTurnIndex: 2,
    tokensPerTurn: 200,
  });
  const config = dcp.normalizeConfig(undefined);
  const ranges = identifySimulatedRanges("fixture", messages, { config, minRangeTokens: 100 });
  // Turn 2's toolCall (index 9) + toolResult (index 10) target a protected path (.env) and must
  // never appear inside any range -- only those two messages are excluded (the turn's own
  // user/assistant-text messages at 8 and 11 contain no protected content, so they remain
  // eligible), so no recorded range may span across (or into) indices 9-10.
  for (const range of ranges) {
    assert.ok(
      range.rangeEnd <= 9 || range.rangeStart >= 11,
      "no range may include the protected toolCall/toolResult pair (messages 9-10)",
    );
  }
  assert.ok(ranges.length >= 2, "the protected pair must force at least two distinct ranges");
  // Non-overlap across all recorded ranges.
  const sorted = [...ranges].sort((a, b) => a.rangeStart - b.rangeStart);
  for (let i = 1; i < sorted.length; i++) {
    assert.ok(sorted[i].rangeStart >= sorted[i - 1].rangeEnd, "ranges must never overlap");
  }
});

test("identifySimulatedRanges excludes the other result of a protected multi-call assistant", () => {
  const messages = mixedToolTurn();
  for (let f = 0; f < 4; f++) {
    messages.push(userMsg(`filler${f}`));
    messages.push(assistantTextMsg(`ack${f}`));
  }
  function ranges(toolNames) {
    const config = {
      ...dcp.normalizeConfig(undefined),
      protections: { toolNames, pathGlobs: [], recentTurns: 4 },
    };
    return identifySimulatedRanges("fixture", messages, { config, minRangeTokens: 50 });
  }
  assert.deepEqual(ranges(["todo"]), []);
  assert.ok(ranges([]).some(({ rangeStart, rangeEnd }) => rangeStart <= 3 && rangeEnd > 3));
});

test("identifySimulatedRanges: a run bounded by an excluded message below the floor is never recorded, even as later turns are added", () => {
  // Turn 0 is small (below floor) and immediately followed by a protected turn -- this run can
  // never grow (it's capped on the right by the exclusion), so it must never be recorded.
  const messages = buildRangeFixtureMessages({
    turns: 6,
    fillerTurns: 4,
    protectedTurnIndex: 1,
    tokensPerTurn: 10,
  });
  const config = dcp.normalizeConfig(undefined);
  // The protected pair at 5–6 closes a short run. Only the trailing run can reach 50 tokens.
  const ranges = identifySimulatedRanges("fixture", messages, { config, minRangeTokens: 50 });
  assert.ok(ranges.some((range) => range.rangeStart === 7));
  assert.ok(ranges.every((range) => range.rangeStart >= 7));
});

test("identifySimulatedRanges: each distinct range is recorded exactly once (no duplicate keys) across all call boundaries", () => {
  const messages = buildRangeFixtureMessages({ turns: 6, fillerTurns: 4, tokensPerTurn: 200 });
  const config = dcp.normalizeConfig(undefined);
  const ranges = identifySimulatedRanges("fixture", messages, { config, minRangeTokens: 100 });
  const keys = new Set();
  for (const range of ranges) {
    const key = `${range.rangeStart}:${range.rangeEnd}`;
    assert.ok(!keys.has(key), `range ${key} must only be recorded once`);
    keys.add(key);
  }
  assert.ok(ranges.length > 0);
});

test("identifySimulatedRanges is deterministic across repeated runs", () => {
  const messages = buildRangeFixtureMessages({
    turns: 6,
    fillerTurns: 4,
    protectedTurnIndex: 3,
    tokensPerTurn: 200,
  });
  const config = dcp.normalizeConfig(undefined);
  const a = identifySimulatedRanges("fixture", messages, { config, minRangeTokens: 100 });
  const b = identifySimulatedRanges("fixture", messages, { config, minRangeTokens: 100 });
  assert.deepEqual(a, b);
});

// --- Summary-size / cost / realized-benefit math ---

test("buildSimulatedCandidate: summaryTokens uses fraction * rangeTokens, floored at summaryMinTokens", () => {
  const range = {
    sessionFile: "f",
    rangeStart: 0,
    rangeEnd: 4,
    rangeTokens: 1000,
    boundaryMessageIndex: 4,
    tailTokensAfterEarliestChange: 1000,
    actualRemainingCalls: 5,
  };
  const above = buildSimulatedCandidate(range, {
    fraction: 0.15,
    summaryMinTokens: 100,
    ratios: [0.1],
  });
  assert.equal(above.summaryTokens, 150, "0.15 * 1000 = 150 > floor of 100");

  const belowFloor = buildSimulatedCandidate(range, {
    fraction: 0.05,
    summaryMinTokens: 200,
    ratios: [0.1],
  });
  assert.equal(belowFloor.summaryTokens, 200, "0.05 * 1000 = 50 < floor of 200 -> floor wins");
});

test("buildSimulatedCandidate: cost model matches oneTimeCost/recurringSaving/realizedNetBenefit formulas exactly, incl. summarizer cost multiplier", () => {
  const range = {
    sessionFile: "f",
    rangeStart: 2,
    rangeEnd: 6,
    rangeTokens: 1000,
    boundaryMessageIndex: 6,
    tailTokensAfterEarliestChange: 4000,
    actualRemainingCalls: 3,
  };
  const ratio = 0.1;
  const summarizerCostMult = 2.5;
  const candidate = buildSimulatedCandidate(range, {
    fraction: 0.2,
    summaryMinTokens: 50,
    summarizerCostMult,
    ratios: [ratio],
  });
  const summaryTokens = 200; // 0.2 * 1000
  assert.equal(candidate.summaryTokens, summaryTokens);

  const r = candidate.byRatio[ratio];
  const expectedCacheBustPenalty = (1 - ratio) * range.tailTokensAfterEarliestChange;
  const expectedRecurringSaving = ratio * (range.rangeTokens - summaryTokens);
  const expectedSummarizerCost = summarizerCostMult * (range.rangeTokens + summaryTokens);
  const expectedOneTimeCost = expectedCacheBustPenalty + expectedSummarizerCost;
  const expectedRealized =
    range.actualRemainingCalls * expectedRecurringSaving - expectedOneTimeCost;

  assert.ok(Math.abs(r.cacheBustPenalty - expectedCacheBustPenalty) < 1e-9);
  assert.ok(Math.abs(r.recurringSaving - expectedRecurringSaving) < 1e-9);
  assert.ok(Math.abs(r.summarizerCost - expectedSummarizerCost) < 1e-9);
  assert.ok(Math.abs(r.oneTimeCost - expectedOneTimeCost) < 1e-9);
  assert.ok(Math.abs(r.realizedNetBenefit - expectedRealized) < 1e-9);
  assert.equal(r.breakEvenCalls, expectedOneTimeCost / expectedRecurringSaving);
});

test("buildSimulatedCandidate: a higher summarizer cost multiplier strictly increases oneTimeCost and decreases realizedNetBenefit", () => {
  const range = {
    sessionFile: "f",
    rangeStart: 0,
    rangeEnd: 4,
    rangeTokens: 1000,
    boundaryMessageIndex: 4,
    tailTokensAfterEarliestChange: 500,
    actualRemainingCalls: 10,
  };
  const cheap = buildSimulatedCandidate(range, {
    fraction: 0.15,
    summarizerCostMult: 0.5,
    ratios: [0.1],
  }).byRatio[0.1];
  const expensive = buildSimulatedCandidate(range, {
    fraction: 0.15,
    summarizerCostMult: 5,
    ratios: [0.1],
  }).byRatio[0.1];
  assert.ok(expensive.oneTimeCost > cheap.oneTimeCost);
  assert.ok(expensive.realizedNetBenefit < cheap.realizedNetBenefit);
});

test("expanding summaries incur a cost on every call even with a free summarizer", () => {
  const range = { rangeTokens: 100, tailTokensAfterEarliestChange: 150, actualRemainingCalls: 3 };
  const { byRatio } = buildSimulatedCandidate(range, {
    fraction: 0.1,
    summaryMinTokens: 200,
    summarizerCostMult: 0,
    ratios: [0.1, 1],
  });
  assert.equal(byRatio[0.1].recurringSaving, -10);
  assert.equal(byRatio[0.1].realizedNetBenefit, -135 - 3 * 10);
  assert.equal(byRatio[0.1].breakEvenCalls, Infinity);
  assert.equal(byRatio[1].oneTimeCost, 0);
  assert.equal(byRatio[1].breakEvenCalls, Infinity);
  assert.equal(byRatio[1].realizedNetBenefit, -300);
});

test("computeSimulatedAggregate: distinct --sim-summary-fraction values produce distinct populations/totals", () => {
  const ranges = [
    {
      sessionFile: "f",
      rangeStart: 0,
      rangeEnd: 4,
      rangeTokens: 4000,
      boundaryMessageIndex: 4,
      tailTokensAfterEarliestChange: 500,
      actualRemainingCalls: 20,
    },
    {
      sessionFile: "f",
      rangeStart: 8,
      rangeEnd: 12,
      rangeTokens: 3000,
      boundaryMessageIndex: 12,
      tailTokensAfterEarliestChange: 300,
      actualRemainingCalls: 15,
    },
  ];
  const aggregate = computeSimulatedAggregate(ranges, {
    fractions: [0.1, 0.15, 0.3],
    ratios: [0.1],
    summaryMinTokens: 200,
    summarizerCostMult: 1,
  });
  assert.equal(aggregate.rangeCount, 2);
  assert.equal(aggregate.rangeSizeDistribution.count, 2);

  const totals = [0.1, 0.15, 0.3].map(
    (f) => aggregate.byFraction[f].byRatio[0.1].sweep.totalAtRecommended,
  );
  // A larger summary fraction means a bigger (more expensive-to-produce, less-saving) summary,
  // so total realized net benefit at each population's own optimal T must strictly decrease.
  assert.ok(
    totals[0] > totals[1],
    `fraction=0.1 (${totals[0]}) should beat fraction=0.15 (${totals[1]})`,
  );
  assert.ok(
    totals[1] > totals[2],
    `fraction=0.15 (${totals[1]}) should beat fraction=0.3 (${totals[2]})`,
  );
});

// --- runBenchmark / JSON shape (--simulate-compression) ---

test("runBenchmark with --simulate-compression adds a new top-level `simulated` section without disturbing existing keys", async () => {
  const result = await runBenchmark({
    paths: [fixturesDir],
    ratios: [0.1, 0.25],
    simulateCompression: true,
    simSummaryFractions: [0.1, 0.15, 0.3],
    simMinRangeTokens: 100,
  });
  assert.ok(result.simulated, "a `simulated` top-level section must be present");
  assert.equal(typeof result.simulated.rangeCount, "number");
  assert.equal(typeof result.simulated.rangeSizeDistribution, "object");
  assert.deepEqual(Object.keys(result.simulated.byFraction).sort(), ["0.1", "0.15", "0.3"]);
  for (const fraction of [0.1, 0.15, 0.3]) {
    const byFraction = result.simulated.byFraction[fraction];
    assert.equal(typeof byFraction.candidateCount, "number");
    assert.ok(byFraction.byRatio[0.1]);
    assert.ok(byFraction.byRatio[0.25]);
    assert.ok(byFraction.byRatio[0.1].sweep);
  }

  for (const session of result.sessionResults) {
    assert.ok(Array.isArray(session.simulatedRanges));
  }

  // Existing shape is fully preserved (byte-stable) alongside the new section.
  assert.equal(typeof result.aggregate.candidateCount, "number");
  assert.equal(typeof result.aggregate.byStrategy, "object");

  // Full payload remains JSON-serializable.
  const json = JSON.stringify(result);
  const parsed = JSON.parse(json);
  assert.ok(parsed.simulated);
});

test("runBenchmark --simulate-compression finds simulated ranges on the range-compression fixture with a low floor, respecting the protected .env turn", async () => {
  const result = await runBenchmark({
    paths: [fixture("range-compression.jsonl")],
    ratios: [0.1],
    simulateCompression: true,
    simMinRangeTokens: 500,
  });
  const session = result.sessionResults.find((s) =>
    s.sessionFile.endsWith("range-compression.jsonl"),
  );
  // The .env call and result occupy indices 9 and 10. Range ends are exclusive.
  const ranges = session.simulatedRanges;
  assert.ok(ranges.some(({ rangeEnd }) => rangeEnd <= 9));
  assert.ok(ranges.some(({ rangeStart }) => rangeStart >= 11));
  assert.ok(ranges.every(({ rangeStart, rangeEnd }) => rangeEnd <= 9 || rangeStart >= 11));
  assert.equal(result.simulated.rangeCount, ranges.length);
});

test("branch traversal stops at missing parents and cycles", async () => {
  const { branchIds } = await import("../shared/session-branch/session-branch.ts");
  const ids = new Map([
    ["b", { parentId: "a" }],
    ["a", { parentId: "b" }],
    ["x", { parentId: "missing" }],
  ]);
  assert.deepEqual([...branchIds("b", ids)], ["b", "a"]);
  assert.deepEqual([...branchIds("x", ids)], ["x"]);
  assert.deepEqual([...branchIds(null, ids)], []);
});
