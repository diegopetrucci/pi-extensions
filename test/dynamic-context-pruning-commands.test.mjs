import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const modulePath = path.join(repoRoot, "extensions/dynamic-context-pruning/index.ts");
const dcp = await import(pathToFileURL(modulePath).href);

const {
  defaultConfig,
  parseContextPruningArgs,
  applyContextPruningConfigMutation,
  contextPruningUsage,
  formatStatusReport,
  formatStatsReport,
  buildArgsDigest,
  buildPrunableItems,
  buildActiveResultDecisionMap,
  formatPrunableItemOption,
  buildPrunableItemPickerOptions,
  formatPrunableItemDetail,
  formatPrunableItemsReport,
  sessionEntriesToMessages,
  normalizeSessionProjection,
  buildManualPruneProposal,
  proposalToDecisionRecord,
  buildRestoreRecord,
  parseRestoreRecord,
  resolvePruneTombstoneState,
  runDynamicContextPruningPipeline,
  emptyCumulativeStats,
  foldStatsRecord,
  computeCacheCostModel,
  default: dynamicContextPruningExtension,
} = dcp;

function setEnv(t, key, value) {
  const original = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  t.after(() => {
    if (original === undefined) delete process.env[key];
    else process.env[key] = original;
  });
}

function setupAgentDir(t) {
  const rootDir = mkdtempSync(path.join(os.tmpdir(), "dynamic-context-pruning-commands-test-"));
  const agentDir = path.join(rootDir, "agent");
  mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
  setEnv(t, "PI_CODING_AGENT_DIR", agentDir);
  t.after(() => rmSync(rootDir, { recursive: true, force: true }));
  return agentDir;
}

function decisionEntry(decision, overrides = {}) {
  return {
    type: "custom",
    id: overrides.id ?? "e-decision",
    parentId: overrides.parentId ?? null,
    timestamp: overrides.timestamp ?? new Date().toISOString(),
    customType: "dynamic-context-pruning:decision",
    data: decision,
  };
}

function restoreEntry(record, overrides = {}) {
  return {
    type: "custom",
    id: overrides.id ?? "e-restore",
    parentId: overrides.parentId ?? null,
    timestamp: overrides.timestamp ?? new Date().toISOString(),
    customType: "dynamic-context-pruning:restore",
    data: record,
  };
}

function toolCallMessages({
  toolCallId = "call_1",
  toolName = "bash",
  args = { command: "ls" },
  resultText = "a".repeat(400),
  isError = false,
} = {}) {
  return [
    { role: "user", content: "do the thing", timestamp: 1 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: toolCallId, name: toolName, arguments: args }],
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

function contextEditProjectionFixture() {
  const userMessage = { role: "user", content: "inspect the current context", timestamp: 1 };
  const omittedToolCall = {
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: "omitted-call",
        name: "omitted-tool",
        arguments: { path: "omitted.txt" },
      },
    ],
    timestamp: 2,
  };
  const omittedResult = {
    role: "toolResult",
    toolCallId: "omitted-call",
    toolName: "omitted-tool",
    content: [{ type: "text", text: "o".repeat(400) }],
    isError: false,
    timestamp: 3,
  };
  const keptToolCall = {
    role: "assistant",
    content: [
      { type: "toolCall", id: "kept-call", name: "kept-tool", arguments: { path: "kept.txt" } },
    ],
    timestamp: 4,
  };
  const keptResult = {
    role: "toolResult",
    toolCallId: "kept-call",
    toolName: "kept-tool",
    content: [{ type: "text", text: "k".repeat(400) }],
    isError: false,
    timestamp: 5,
  };
  const replacementResult = {
    ...keptResult,
    content: [{ type: "text", text: "replacement result" }],
  };
  let timestampCounter = 0;
  const entry = (id, message) => ({
    type: "message",
    id,
    parentId: null,
    timestamp: `2026-01-01T00:00:${String(timestampCounter++).padStart(2, "0")}.000Z`,
    message,
  });
  const userEntry = entry("user-entry", userMessage);
  const omittedCallEntry = entry("omitted-call-entry", omittedToolCall);
  const omittedResultEntry = entry("omitted-result-entry", omittedResult);
  const keptCallEntry = entry("kept-call-entry", keptToolCall);
  const keptResultEntry = entry("kept-result-entry", keptResult);
  const omissionEdit = {
    type: "context_edit",
    id: "omit-edit",
    parentId: "omitted-result-entry",
    timestamp: "2026-01-01T00:00:10.000Z",
    targetId: "omitted-result-entry",
    replacement: null,
  };
  const entries = [
    userEntry,
    omittedCallEntry,
    omittedResultEntry,
    keptCallEntry,
    keptResultEntry,
    omissionEdit,
  ];
  const projection = {
    entries: [
      { sourceEntry: userEntry, messages: [userMessage] },
      { sourceEntry: omittedCallEntry, messages: [] },
      { sourceEntry: omittedResultEntry, messages: [] },
      { sourceEntry: keptCallEntry, messages: [keptToolCall] },
      { sourceEntry: keptResultEntry, messages: [replacementResult] },
      { sourceEntry: omissionEdit, messages: [] },
    ],
    messages: [userMessage, keptToolCall, replacementResult],
  };
  return { entries, projection, userMessage, omittedResult, replacementResult };
}

// ---------------------------------------------------------------------------
// parseContextPruningArgs
// ---------------------------------------------------------------------------

test('parseContextPruningArgs: no args and "help" both yield help', () => {
  assert.deepEqual(parseContextPruningArgs(""), { kind: "help" });
  assert.deepEqual(parseContextPruningArgs("   "), { kind: "help" });
  assert.deepEqual(parseContextPruningArgs("help"), { kind: "help" });
  assert.deepEqual(parseContextPruningArgs("--help"), { kind: "help" });
});

test("parseContextPruningArgs: status/stats/on/off/toggle", () => {
  assert.deepEqual(parseContextPruningArgs("status"), { kind: "status" });
  assert.deepEqual(parseContextPruningArgs("STATS"), { kind: "stats" });
  assert.deepEqual(parseContextPruningArgs("on"), { kind: "enabled", value: true });
  assert.deepEqual(parseContextPruningArgs("off"), { kind: "enabled", value: false });
  assert.deepEqual(parseContextPruningArgs("toggle"), { kind: "toggle" });
});

test("parseContextPruningArgs: strategy aliases remain case-insensitive across documented forms", () => {
  const aliases = [
    ["dedupe", "dedupe"],
    ["ERROR-PURGE", "errorPurge"],
    ["errorPurge", "errorPurge"],
    ["error_purge", "errorPurge"],
    ["SUPERSEDED-FILE-OPS", "supersededFileOps"],
    ["supersededFileOps", "supersededFileOps"],
    ["SUPERSEDED_FILE_OPS", "supersededFileOps"],
  ];

  for (const [alias, strategy] of aliases) {
    assert.deepEqual(
      parseContextPruningArgs(`strategy ${alias} on`),
      { kind: "strategy", strategy, value: true },
      alias,
    );
  }
});

test("parseContextPruningArgs: inherited strategy names are unknown and do not affect aliases", () => {
  for (const alias of ["toString", "valueOf", "constructor", "hasOwnProperty", "__proto__"]) {
    const raw = `strategy ${alias} on`;
    assert.deepEqual(parseContextPruningArgs(raw), { kind: "unknown", raw }, alias);
  }

  assert.deepEqual(parseContextPruningArgs("strategy errorPurge off"), {
    kind: "strategy",
    strategy: "errorPurge",
    value: false,
  });
});

test("parseContextPruningArgs: gate on|off|always-apply", () => {
  assert.deepEqual(parseContextPruningArgs("gate on"), { kind: "gate", mode: "on" });
  assert.deepEqual(parseContextPruningArgs("gate off"), { kind: "gate", mode: "off" });
  assert.deepEqual(parseContextPruningArgs("gate always-apply"), {
    kind: "gate",
    mode: "always-apply",
  });
});

test("parseContextPruningArgs: unknown subcommands and malformed strategy/gate args", () => {
  assert.deepEqual(parseContextPruningArgs("bogus"), { kind: "unknown", raw: "bogus" });
  assert.deepEqual(parseContextPruningArgs("strategy nope on"), {
    kind: "unknown",
    raw: "strategy nope on",
  });
  assert.deepEqual(parseContextPruningArgs("strategy dedupe sideways"), {
    kind: "unknown",
    raw: "strategy dedupe sideways",
  });
  assert.deepEqual(parseContextPruningArgs("strategy dedupe"), {
    kind: "unknown",
    raw: "strategy dedupe",
  });
  assert.deepEqual(parseContextPruningArgs("gate maybe"), { kind: "unknown", raw: "gate maybe" });
});

test("contextPruningUsage mentions every subcommand", () => {
  const usage = contextPruningUsage();
  for (const token of ["status", "stats", "on", "off", "toggle", "strategy", "gate"]) {
    assert.ok(usage.includes(token), `usage text should mention "${token}"`);
  }
});

// ---------------------------------------------------------------------------
// applyContextPruningConfigMutation: config transitions
// ---------------------------------------------------------------------------

test("applyContextPruningConfigMutation: on/off/toggle", () => {
  const base = defaultConfig();
  assert.equal(
    applyContextPruningConfigMutation(base, { kind: "enabled", value: false }).config.enabled,
    false,
  );
  assert.equal(
    applyContextPruningConfigMutation(base, { kind: "enabled", value: true }).config.enabled,
    true,
  );

  const disabled = { ...base, enabled: false };
  assert.equal(
    applyContextPruningConfigMutation(disabled, { kind: "toggle" }).config.enabled,
    true,
  );
  assert.equal(applyContextPruningConfigMutation(base, { kind: "toggle" }).config.enabled, false);
});

test("applyContextPruningConfigMutation: strategy toggles only the targeted strategy", () => {
  const base = defaultConfig();
  const { config } = applyContextPruningConfigMutation(base, {
    kind: "strategy",
    strategy: "errorPurge",
    value: false,
  });
  assert.equal(config.strategies.errorPurge.enabled, false);
  assert.equal(config.strategies.dedupe.enabled, true);
  assert.equal(config.strategies.supersededFileOps.enabled, true);
  // minTurnsOld untouched
  assert.equal(config.strategies.errorPurge.minTurnsOld, base.strategies.errorPurge.minTurnsOld);
});

test("applyContextPruningConfigMutation: gate mode transitions", () => {
  const base = defaultConfig();
  for (const mode of ["on", "off", "always-apply"]) {
    const { config, message } = applyContextPruningConfigMutation(base, { kind: "gate", mode });
    assert.equal(config.gate.mode, mode);
    assert.ok(message.includes(mode));
  }
});

test("applyContextPruningConfigMutation is pure (does not mutate the input config)", () => {
  const base = defaultConfig();
  const snapshot = JSON.parse(JSON.stringify(base));
  applyContextPruningConfigMutation(base, { kind: "enabled", value: false });
  applyContextPruningConfigMutation(base, { kind: "strategy", strategy: "dedupe", value: false });
  applyContextPruningConfigMutation(base, { kind: "gate", mode: "off" });
  assert.deepEqual(base, snapshot);
});

// ---------------------------------------------------------------------------
// Config persistence round-trip (temp agent dir), mirroring the sibling
// config test's PI_CODING_AGENT_DIR convention.
// ---------------------------------------------------------------------------

test("a /context-pruning config mutation round-trips through writeConfig/readConfig", async (t) => {
  setupAgentDir(t);
  const base = await dcp.__testing.readConfig();
  const { config: afterOff } = applyContextPruningConfigMutation(base, {
    kind: "enabled",
    value: false,
  });
  await dcp.__testing.writeConfig(afterOff);

  const raw = JSON.parse(readFileSync(dcp.__testing.getConfigPath(), "utf8"));
  assert.equal(raw.enabled, false);

  const reloaded = await dcp.__testing.readConfig();
  assert.equal(reloaded.enabled, false);

  const { config: afterStrategyOff } = applyContextPruningConfigMutation(reloaded, {
    kind: "strategy",
    strategy: "supersededFileOps",
    value: false,
  });
  const { config: afterGate } = applyContextPruningConfigMutation(afterStrategyOff, {
    kind: "gate",
    mode: "always-apply",
  });
  await dcp.__testing.writeConfig(afterGate);

  const finalReloaded = await dcp.__testing.readConfig();
  assert.equal(finalReloaded.enabled, false);
  assert.equal(finalReloaded.strategies.supersededFileOps.enabled, false);
  assert.equal(finalReloaded.gate.mode, "always-apply");
});

// ---------------------------------------------------------------------------
// formatStatusReport / formatStatsReport
// ---------------------------------------------------------------------------

test("formatStatusReport includes enabled state, strategies, protections, and snapshot", () => {
  const config = defaultConfig();
  const lines = formatStatusReport({
    config,
    contextUsage: { tokens: 1200, contextWindow: 100000, percent: 1.2 },
    lastSnapshot: { rawTokens: 500, effectiveTokens: 300, tokensSavedThisCall: 200 },
  }).join("\n");
  assert.match(lines, /ENABLED/);
  assert.match(lines, /Gate: mode=on thresholds=\{idle:22, mid_loop:1\} cachedPriceRatio=0\.1/);
  assert.match(lines, /dedupe: on/);
  assert.match(lines, /error-purge: on/);
  assert.match(lines, /superseded-file-ops: on/);
  assert.match(lines, /recentTurns=/);
  assert.match(lines, /raw=500 tok, effective=300 tok, saved=200 tok/);
  assert.match(lines, /1200 \/ 100000 tokens \(1.2%\)/);
});

test("formatStatusReport shows effective custom state thresholds rather than the global fallback", () => {
  const config = defaultConfig();
  config.gate.breakEvenThreshold = 50;
  config.gate.breakEvenThresholdByState = { idle: 0, mid_loop: 12 };
  assert.equal(
    formatStatusReport({ config })[1],
    "Gate: mode=on thresholds={idle:0, mid_loop:12} cachedPriceRatio=0.1",
  );
});

test("formatStatusReport resolves invalid state overrides through the global fallback", () => {
  const config = defaultConfig();
  config.gate.breakEvenThreshold = 50;
  config.gate.breakEvenThresholdByState = { idle: undefined, mid_loop: NaN };
  assert.equal(
    formatStatusReport({ config })[1],
    "Gate: mode=on thresholds={idle:50, mid_loop:50} cachedPriceRatio=0.1",
  );
});

test("formatStatusReport degrades gracefully with no snapshot/usage yet", () => {
  const config = { ...defaultConfig(), enabled: false };
  const lines = formatStatusReport({ config }).join("\n");
  assert.match(lines, /disabled/);
  assert.match(lines, /no context snapshot yet/);
});

test("formatStatsReport reports totals and a sorted per-strategy breakdown", () => {
  let stats = emptyCumulativeStats();
  stats = foldStatsRecord(stats, {
    idempotencyKey: "a",
    strategyId: "dedupe",
    tokensRemoved: 100,
    appliedAt: "t1",
  });
  stats = foldStatsRecord(stats, {
    idempotencyKey: "b",
    strategyId: "error-purge",
    tokensRemoved: 30,
    appliedAt: "t2",
  });
  const lines = formatStatsReport(stats);
  assert.equal(lines[0], "Total tokens saved: 130 across 2 prune(s).");
  assert.ok(lines.some((l) => l.includes("dedupe: 100 tok saved across 1 prune(s)")));
  assert.ok(lines.some((l) => l.includes("error-purge: 30 tok saved across 1 prune(s)")));
});

test('formatStatsReport reports "no prunes recorded yet" for empty stats', () => {
  const lines = formatStatsReport(emptyCumulativeStats());
  assert.ok(lines.some((l) => l.includes("No prunes recorded yet.")));
});

// ---------------------------------------------------------------------------
// buildArgsDigest
// ---------------------------------------------------------------------------

test("buildArgsDigest returns the full canonical JSON when short enough", () => {
  const digest = buildArgsDigest({ b: 2, a: 1 });
  assert.equal(digest, '{"a":1,"b":2}');
});

test("buildArgsDigest truncates long argument JSON to maxLength with an ellipsis", () => {
  const args = { command: "x".repeat(200) };
  const digest = buildArgsDigest(args, 40);
  assert.equal(digest.length, 40);
  assert.ok(digest.endsWith("\u2026"));
});

test("buildArgsDigest handles undefined/empty args", () => {
  assert.equal(buildArgsDigest(undefined), "{}");
});

// ---------------------------------------------------------------------------
// sessionEntriesToMessages
// ---------------------------------------------------------------------------

test('sessionEntriesToMessages extracts only "message"-typed entries in order', () => {
  const entries = [
    {
      type: "message",
      id: "m1",
      parentId: null,
      timestamp: "t0",
      message: { role: "user", content: "hi", timestamp: 1 },
    },
    { type: "custom", id: "c1", parentId: "m1", timestamp: "t1", customType: "x", data: {} },
    {
      type: "message",
      id: "m2",
      parentId: "c1",
      timestamp: "t2",
      message: { role: "assistant", content: [], timestamp: 2 },
    },
  ];
  const messages = sessionEntriesToMessages(entries);
  assert.equal(messages.length, 2);
  assert.equal(messages[0].role, "user");
  assert.equal(messages[1].role, "assistant");
});

test("sessionEntriesToMessages uses canonical projection omission/replacement and preserves the older fallback", () => {
  const { entries, projection, omittedResult, replacementResult } = contextEditProjectionFixture();
  const normalized = normalizeSessionProjection(projection);
  assert.ok(normalized);

  const legacyMessages = sessionEntriesToMessages(entries);
  assert.ok(
    legacyMessages.includes(omittedResult),
    "older runtimes still reconstruct from raw message entries",
  );

  const projectedMessages = sessionEntriesToMessages(entries, normalized);
  assert.deepEqual(projectedMessages, projection.messages);
  assert.equal(
    projectedMessages.includes(omittedResult),
    false,
    "context-omitted content must not enter the picker inventory",
  );
  assert.ok(
    projectedMessages.includes(replacementResult),
    "the projected replacement must be used",
  );

  const items = buildPrunableItems(projectedMessages, new Map(), new Set());
  assert.deepEqual(
    items.map((item) => item.toolCallId),
    ["kept-call"],
  );
  assert.equal(items[0].estimatedTokens, Math.ceil("replacement result".length / 4));
});

test("canonical projection derives its flattened messages from provenance entries", () => {
  const { entries, projection, omittedResult, replacementResult } = contextEditProjectionFixture();
  const stale = {
    ...projection,
    messages: [omittedResult, { role: "user", content: "invented flattened record" }],
  };
  const normalized = normalizeSessionProjection(stale);
  assert.ok(normalized);
  const projectedMessages = sessionEntriesToMessages(entries, normalized);
  assert.equal(projectedMessages.includes(omittedResult), false);
  assert.equal(
    projectedMessages.some((message) => message.content === "invented flattened record"),
    false,
  );
  assert.ok(projectedMessages.includes(replacementResult));
});

test("malformed canonical projection is rejected so session reconstruction falls back to raw messages", () => {
  const { entries, projection, omittedResult } = contextEditProjectionFixture();
  const malformedSource = structuredClone(projection);
  malformedSource.entries[0].sourceEntry.id = 42;
  assert.equal(normalizeSessionProjection(malformedSource), undefined);
  assert.ok(
    sessionEntriesToMessages(entries, normalizeSessionProjection(malformedSource)).includes(
      omittedResult,
    ),
  );

  const malformedRole = structuredClone(projection);
  malformedRole.entries[0].messages[0] = { content: "missing role" };
  assert.equal(normalizeSessionProjection(malformedRole), undefined);

  const malformedType = structuredClone(projection);
  malformedType.entries[0].sourceEntry.type = 42;
  assert.equal(normalizeSessionProjection(malformedType), undefined);
});

test("/prune uses the canonical projected message list when the host exposes it", async () => {
  const { entries, projection } = contextEditProjectionFixture();
  const commands = new Map();
  const pi = {
    on() {},
    registerCommand(name, command) {
      commands.set(name, command);
    },
    appendEntry() {},
  };
  dynamicContextPruningExtension(pi);

  const selectCalls = [];
  const ctx = {
    hasUI: true,
    ui: {
      async select(title, options) {
        selectCalls.push({ title, options });
        return "Done";
      },
      notify() {},
    },
    sessionManager: {
      getBranch() {
        return entries;
      },
      buildSessionProjection() {
        return projection;
      },
    },
  };

  await commands.get("prune").handler("", ctx);
  assert.equal(selectCalls.length, 1);
  assert.equal(selectCalls[0].options.at(-1), "Done");
  assert.equal(
    selectCalls[0].options.length,
    2,
    "only the projected kept result plus Done should be offered",
  );
  assert.match(selectCalls[0].options[0], /kept-tool/);
  assert.doesNotMatch(selectCalls[0].options[0], /omitted-tool/);
  assert.match(selectCalls[0].options[0], /~5 tok/);
});

test("/prune retains the raw branch-entry fallback when buildSessionProjection is unavailable", async () => {
  const { entries } = contextEditProjectionFixture();
  const commands = new Map();
  const pi = {
    on() {},
    registerCommand(name, command) {
      commands.set(name, command);
    },
    appendEntry() {},
  };
  dynamicContextPruningExtension(pi);

  const selectCalls = [];
  const ctx = {
    hasUI: true,
    ui: {
      async select(title, options) {
        selectCalls.push({ title, options });
        return "Done";
      },
      notify() {},
    },
    sessionManager: {
      getBranch() {
        return entries;
      },
    },
  };

  await commands.get("prune").handler("", ctx);
  const rows = selectCalls[0].options.slice(0, -1);
  assert.equal(rows.length, 2, "the compatibility fallback keeps the prior raw inventory behavior");
  assert.ok(rows.some((row) => row.includes("omitted-tool")));
  assert.ok(rows.some((row) => row.includes("~100 tok")));
});

// ---------------------------------------------------------------------------
// buildPrunableItems / formatPrunableItemOption / formatPrunableItemDetail
// ---------------------------------------------------------------------------

test('buildPrunableItems reports an unpruned tool result as "active"', () => {
  const messages = toolCallMessages({
    toolCallId: "c1",
    toolName: "read",
    args: { path: "a.txt" },
    resultText: "hello world",
  });
  const items = buildPrunableItems(messages, new Map(), new Set());
  assert.equal(items.length, 1);
  assert.equal(items[0].toolCallId, "c1");
  assert.equal(items[0].toolName, "read");
  assert.equal(items[0].status, "active");
  assert.ok(items[0].estimatedTokens > 0);
  assert.equal(items[0].argsDigest, '{"path":"a.txt"}');
});

test("buildPrunableItems reports a pruned tool result with its active decision", () => {
  const messages = toolCallMessages({ toolCallId: "c1", toolName: "bash" });
  const decision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "dup",
  });
  const activeByToolCallId = buildActiveResultDecisionMap([decision]);
  const items = buildPrunableItems(messages, activeByToolCallId, new Set());
  assert.equal(items[0].status, "pruned");
  assert.equal(items[0].activeDecision.strategyId, "dedupe");
});

test('buildPrunableItems reports a tombstoned item as "restored" when not active', () => {
  const messages = toolCallMessages({ toolCallId: "c1", toolName: "bash" });
  const items = buildPrunableItems(messages, new Map(), new Set(["c1"]));
  assert.equal(items[0].status, "restored");
});

test("buildActiveResultDecisionMap only maps tool_result_content decisions, keeping the first per toolCallId", () => {
  const resultDecision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r",
  });
  const inputDecision = proposalToDecisionRecord({
    strategyId: "error-purge",
    toolCallId: "c2",
    kind: "tool_call_input",
    reason: "r",
  });
  const secondResultDecision = proposalToDecisionRecord({
    strategyId: "manual",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r2",
  });
  const map = buildActiveResultDecisionMap([resultDecision, inputDecision, secondResultDecision]);
  assert.equal(map.size, 1);
  assert.equal(map.get("c1").strategyId, "dedupe");
  assert.equal(map.has("c2"), false);
});

test("formatPrunableItemOption/Detail render tool name, args digest, tokens, and status", () => {
  const messages = toolCallMessages({
    toolCallId: "c1",
    toolName: "bash",
    args: { command: "ls" },
  });
  const items = buildPrunableItems(messages, new Map(), new Set());
  const option = formatPrunableItemOption(items[0]);
  assert.match(option, /bash/);
  assert.match(option, /command/);
  assert.match(option, /not pruned/);

  const cost = computeCacheCostModel({
    tailTokensAfterEarliestChange: 1000,
    tokensRemoved: 100,
    cachedPriceRatio: 0.1,
  });
  const detail = formatPrunableItemDetail(items[0], cost);
  assert.match(detail, /Predicted cache-bust cost/);
  assert.match(detail, /bypass the net-benefit gate/);
});

test("formatPrunableItemsReport degrades to an informative message when nothing is prunable", () => {
  assert.deepEqual(formatPrunableItemsReport([]), [
    "No prunable tool results found in the current model context.",
  ]);
});

test("buildPrunableItemPickerOptions disambiguates duplicate items so each row maps back to its own toolCallId", () => {
  // Two identical tool calls (same tool, same args, same estimated tokens, same status) produce
  // byte-identical formatPrunableItemOption labels; the picker must still be able to distinguish them.
  const messages = [
    { role: "user", content: "do the thing", timestamp: 1 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "dup-1", name: "read", arguments: { path: "a.txt" } }],
      timestamp: 2,
    },
    {
      role: "toolResult",
      toolCallId: "dup-1",
      toolName: "read",
      content: [{ type: "text", text: "hello world" }],
      isError: false,
      timestamp: 3,
    },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "dup-2", name: "read", arguments: { path: "a.txt" } }],
      timestamp: 4,
    },
    {
      role: "toolResult",
      toolCallId: "dup-2",
      toolName: "read",
      content: [{ type: "text", text: "hello world" }],
      isError: false,
      timestamp: 5,
    },
  ];
  const items = buildPrunableItems(messages, new Map(), new Set());
  assert.equal(items.length, 2);

  const baseLabels = items.map((item) => formatPrunableItemOption(item));
  assert.equal(
    baseLabels[0],
    baseLabels[1],
    "precondition: base labels collide for identical tool calls",
  );

  const pickerOptions = buildPrunableItemPickerOptions(items);
  const labels = pickerOptions.map((option) => option.label);
  assert.equal(
    new Set(labels).size,
    labels.length,
    "picker option labels must be unique even when base labels collide",
  );

  // Selecting the SECOND duplicate's label must resolve to the SECOND item's own toolCallId, not the first.
  const secondChoice = labels[1];
  const resolved = pickerOptions.find((option) => option.label === secondChoice)?.item;
  assert.equal(resolved?.toolCallId, "dup-2");

  const firstChoice = labels[0];
  const resolvedFirst = pickerOptions.find((option) => option.label === firstChoice)?.item;
  assert.equal(resolvedFirst?.toolCallId, "dup-1");
});

test("buildPrunableItemPickerOptions is a no-op passthrough (single label) for a single item", () => {
  const messages = toolCallMessages({ toolCallId: "c1", toolName: "bash" });
  const items = buildPrunableItems(messages, new Map(), new Set());
  const pickerOptions = buildPrunableItemPickerOptions(items);
  assert.equal(pickerOptions.length, 1);
  assert.equal(pickerOptions[0].item.toolCallId, "c1");
  assert.match(pickerOptions[0].label, /^1\) /);
});

test("buildPrunableItemPickerOptions returns an empty list for no items", () => {
  assert.deepEqual(buildPrunableItemPickerOptions([]), []);
});

// ---------------------------------------------------------------------------
// Restore/tombstone semantics
// ---------------------------------------------------------------------------

test("buildRestoreRecord / parseRestoreRecord round-trip; parseRestoreRecord rejects malformed payloads", () => {
  const record = buildRestoreRecord("k1", "2026-01-01T00:00:00.000Z");
  assert.deepEqual(record, { idempotencyKey: "k1", createdAt: "2026-01-01T00:00:00.000Z" });
  const parsed = parseRestoreRecord(JSON.parse(JSON.stringify(record)));
  assert.deepEqual(parsed, record);

  assert.equal(parseRestoreRecord(undefined), undefined);
  assert.equal(parseRestoreRecord({}), undefined);
  assert.equal(parseRestoreRecord({ idempotencyKey: "k" }), undefined);
});

test("resolvePruneTombstoneState: a decision with no restore is active", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r",
  });
  const state = resolvePruneTombstoneState([decisionEntry(decision)]);
  assert.ok(state.activeIdempotencyKeys.has(decision.idempotencyKey));
  assert.equal(state.restoredKeys.has(decision.idempotencyKey), false);
  assert.equal(state.activeDecisions.length, 1);
});

test("resolvePruneTombstoneState: a decision followed by a restore is tombstoned (inactive)", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r",
  });
  const entries = [
    decisionEntry(decision, { id: "e1" }),
    restoreEntry(buildRestoreRecord(decision.idempotencyKey), { id: "e2", parentId: "e1" }),
  ];
  const state = resolvePruneTombstoneState(entries);
  assert.equal(state.activeIdempotencyKeys.has(decision.idempotencyKey), false);
  assert.ok(state.restoredKeys.has(decision.idempotencyKey));
  assert.equal(state.activeDecisions.length, 0);
  // History is preserved even though the decision is inactive.
  assert.equal(
    state.lastDecisionByKey.get(decision.idempotencyKey).idempotencyKey,
    decision.idempotencyKey,
  );
});

test("resolvePruneTombstoneState: decision -> restore -> re-decision (same key) is active again (last event wins)", () => {
  const decision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "c1",
    kind: "tool_result_content",
    reason: "r",
  });
  const entries = [
    decisionEntry(decision, { id: "e1" }),
    restoreEntry(buildRestoreRecord(decision.idempotencyKey), { id: "e2", parentId: "e1" }),
    decisionEntry(decision, { id: "e3", parentId: "e2" }),
  ];
  const state = resolvePruneTombstoneState(entries);
  assert.ok(state.activeIdempotencyKeys.has(decision.idempotencyKey));
  assert.equal(state.restoredKeys.has(decision.idempotencyKey), false);
});

test("resolvePruneTombstoneState ignores unrelated/malformed custom entries", () => {
  const entries = [
    {
      type: "custom",
      id: "e1",
      parentId: null,
      timestamp: "t",
      customType: "some-other-extension:thing",
      data: { x: 1 },
    },
    {
      type: "custom",
      id: "e2",
      parentId: "e1",
      timestamp: "t",
      customType: "dynamic-context-pruning:restore",
      data: { garbage: true },
    },
  ];
  const state = resolvePruneTombstoneState(entries);
  assert.equal(state.activeDecisions.length, 0);
  assert.equal(state.restoredKeys.size, 0);
});

test("restoring a read protects its result from every automatic strategy", () => {
  const read = { toolName: "read", args: { path: "lib.ts" }, resultText: "a".repeat(16000) };
  const messages = [
    ...toolCallMessages({ ...read, toolCallId: "read:1" }),
    ...toolCallMessages({ ...read, toolCallId: "read:2" }),
  ];
  const config = defaultConfig();
  config.protections.recentTurns = 0;
  const run = (...keys) =>
    runDynamicContextPruningPipeline({
      messages,
      config,
      persistedDecisions: [],
      knownIdempotencyKeys: new Set(),
      restoredIdempotencyKeys: new Set(keys),
    });

  // Restoring a different result or the same call's input leaves this result eligible.
  const before = run("manual:tool_result_content:read:2", "error-purge:tool_call_input:read:1");
  const [decision] = before.newlyAppliedDecisions;
  assert.equal(decision.idempotencyKey, "dedupe:tool_result_content:read:1");

  const manual = proposalToDecisionRecord(buildManualPruneProposal("read:1"));
  for (const restoredKey of [
    decision.idempotencyKey,
    manual.idempotencyKey,
    "custom:dedupe:tool_result_content:read:1",
  ]) {
    const after = run(restoredKey);
    assert.deepEqual(after.newlyAppliedDecisions, []);
    assert.deepEqual(after.newlyAppliedStats, []);
    assert.equal(after.gate.totalTokensRemoved, 0);
    assert.deepEqual(after.messages, messages);
  }
});

test("a manual prune bypasses the net-benefit gate even when the gate would reject an equivalent automatic proposal", () => {
  // Long tail after the change + tiny savings would normally be rejected by
  // the "on" gate mode; manual decisions must never go through gate
  // evaluation at all (source: "manual" candidates bypass gate entirely).
  const messages = [
    { role: "user", content: "go", timestamp: 1 },
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "call_1", name: "bash", arguments: {} }],
      timestamp: 2,
    },
    {
      role: "toolResult",
      toolCallId: "call_1",
      toolName: "bash",
      content: [{ type: "text", text: "x".repeat(20) }],
      isError: false,
      timestamp: 3,
    },
    // A very large tail after the prune target makes the cache-bust penalty huge relative to the tiny saving above.
    { role: "assistant", content: [{ type: "text", text: "y".repeat(50000) }], timestamp: 4 },
  ];
  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
  };
  const manualDecision = proposalToDecisionRecord(buildManualPruneProposal("call_1"));

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [],
    knownIdempotencyKeys: new Set(),
  });
  // No strategies are registered to propose this automatically, so nothing applies yet.
  assert.equal(result.newlyAppliedDecisions.length, 0);

  // Manual decisions are injected as already-persisted (bypassing the gate entirely, like /prune does).
  const manualResult = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [manualDecision],
    knownIdempotencyKeys: new Set(),
  });
  assert.equal(manualResult.newlyAppliedDecisions.length, 1);
  assert.equal(manualResult.newlyAppliedDecisions[0].source, "manual");
  assert.ok(
    manualResult.messages[2].content[0].text.includes("pruned by"),
    "manual prune must apply regardless of gate economics",
  );
});

test("re-prune after restore works: a fresh manual decision for the same toolCallId applies even though the original key is tombstoned", () => {
  const messages = toolCallMessages({ toolCallId: "call_1", resultText: "a".repeat(500) });
  const config = {
    ...defaultConfig(),
    protections: { ...defaultConfig().protections, recentTurns: 0 },
  };

  const autoDecision = proposalToDecisionRecord({
    strategyId: "dedupe",
    toolCallId: "call_1",
    kind: "tool_result_content",
    reason: "dup",
  });
  // autoDecision was restored (tombstoned); the manual re-prune uses a distinct "manual:" idempotencyKey.
  const manualDecision = proposalToDecisionRecord(buildManualPruneProposal("call_1"));
  assert.notEqual(manualDecision.idempotencyKey, autoDecision.idempotencyKey);

  const result = runDynamicContextPruningPipeline({
    messages,
    config,
    persistedDecisions: [manualDecision],
    knownIdempotencyKeys: new Set(),
    restoredIdempotencyKeys: new Set([autoDecision.idempotencyKey]),
  });
  assert.equal(result.newlyAppliedDecisions.length, 1);
  assert.equal(result.newlyAppliedDecisions[0].idempotencyKey, manualDecision.idempotencyKey);
  assert.ok(result.messages[2].content[0].text.includes("pruned by"));
});
