import assert from "node:assert/strict";
import test from "node:test";

import {
  assistantEntry,
  userEntry,
  toolResultEntry,
  usage,
  toolCatalog,
} from "./support/token-report-fixtures.mjs";

import {
  analyzeCurrentSessionUsage,
  analyzeSessionEntries,
  normalizeUsage,
} from "../extensions/token-report/tokens-analyzer.ts";

test("each recognized usage field counts on its own, including explicit zeroes", () => {
  const aliases = {
    inputTokens: ["input", "inputTokens"],
    outputTokens: ["output", "outputTokens"],
    cacheReadTokens: [
      "cacheRead",
      "cacheReadTokens",
      "cache_read_input_tokens",
      "cacheReadInputTokens",
    ],
    cacheWriteTokens: [
      "cacheWrite",
      "cacheWriteTokens",
      "cache_creation_input_tokens",
      "cacheWriteInputTokens",
    ],
    costUsd: ["cost", "costUsd"],
  };
  for (const [field, names] of Object.entries(aliases)) {
    for (const name of names) {
      for (const value of [0, 10]) {
        const usage = normalizeUsage({ [name]: value });
        assert.equal(usage?.[field], value, name);
        assert.equal(usage.totalTokens, field === "costUsd" ? 0 : value);
      }
    }
  }
  assert.equal(normalizeUsage({ totalTokens: 10, turns: 1 }), undefined);
  assert.equal(normalizeUsage({ cacheRead: 0, cacheReadInputTokens: 10 }).cacheReadTokens, 0);
  assert.equal(normalizeUsage({ cost: { total: 0 }, costUsd: 1 }).costUsd, 0);
});

test("alias-only assistant records contribute to coverage, cache totals and cost", () => {
  const report = analyzeSessionEntries([
    assistantEntry("a", null, "2026-06-15T14:00:00Z", { usage: { cacheReadInputTokens: 10 } }),
    assistantEntry("b", "a", "2026-06-15T14:00:01Z", { usage: { cacheWriteInputTokens: 2 } }),
    assistantEntry("c", "b", "2026-06-15T14:00:02Z", { usage: { costUsd: 0.25 } }),
  ]);
  assert.equal(report.primaryAssistant.usageCoverage.withUsage, 3);
  assert.equal(report.totals.combined.totalTokens, 12);
  assert.equal(report.totals.combined.costUsd, 0.25);
});

test("direct MCP tools count toward estimated MCP attribution when the current tool catalog identifies them", () => {
  const entries = [
    assistantEntry("a1", null, "2026-06-15T14:00:00Z", {
      stopReason: "tool_use",
      content: [
        { type: "toolCall", id: "call-exa-1", name: "exa_search", arguments: { query: "secret" } },
      ],
      usage: usage({ input: 20, output: 5, cost: 0.05 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries, { toolCatalog });

  assert.equal(analysis.tools.totalCalls, 1);
  assert.equal(analysis.tools.mcpCalls, 1);
  assert.equal(analysis.tools.mcpDirectCalls, 1);
  assert.equal(analysis.tools.byTool[0]?.source.kind, "mcp-direct");
  assert.equal(analysis.tools.bySource[0]?.source.kind, "mcp-direct");
});

test("a result without a call contributes to its source without inventing a call", () => {
  const { tools } = analyzeSessionEntries([
    toolResultEntry("r1", null, "2026-06-15T14:00:00Z", "read", undefined, false, "abcd"),
  ]);

  assert.equal(tools.totalCalls, 0);
  assert.equal(tools.totalResults, 1);
  assert.equal(tools.totalToolApproxTokens, 1);
  assert.deepEqual(tools.bySource, [
    { source: tools.byTool[0].source, callCount: 0, approxTokens: 1, tools: ["read"] },
  ]);
  assert.equal(tools.bySource[0].source.kind, "built-in");
});

test("source totals include early results and every tool sharing a source on the active branch", () => {
  const entries = [
    toolResultEntry("r1", null, "2026-06-15T14:00:00Z", "read", undefined, false, "abcde"),
    assistantEntry("a1", "r1", "2026-06-15T14:00:01Z", {
      content: [{ type: "toolCall", id: "r1-call", name: "read", arguments: {} }],
    }),
    toolResultEntry("r2", "a1", "2026-06-15T14:00:02Z", "bash", undefined, true, "oops"),
    toolResultEntry("r3", "r2", "2026-06-15T14:00:03Z", "bash", undefined, false, "done"),
    toolResultEntry("r4", "r3", "2026-06-15T14:00:04Z", "exa_search", undefined, false, "hello"),
    toolResultEntry("sibling", "a1", "2026-06-15T14:00:05Z", "ls", undefined),
  ];
  const { tools } = analyzeSessionEntries(entries, { activeLeafId: "r4", toolCatalog });

  // read contributes two result tokens and one argument token. Both bash results add one each.
  assert.deepEqual(
    tools.bySource.map(({ source, callCount, approxTokens, tools: names }) => [
      source.kind,
      callCount,
      approxTokens,
      names,
    ]),
    [
      ["built-in", 1, 5, ["bash", "read"]],
      ["mcp-direct", 0, 2, ["exa_search"]],
    ],
  );
  assert.equal(tools.mcpCalls, 0);
  assert.equal(tools.mcpApproxTokens, 2);
  assert.equal(tools.totalErrors, 1);
  assert.equal(tools.totalToolApproxTokens, 7);
  assert.equal(
    tools.bySource.reduce((sum, group) => sum + group.approxTokens, 0),
    tools.totalToolApproxTokens,
  );
});

// ---------------------------------------------------------------------------
// Cache-miss detection tests (ported from pi-coding-agent@0.80.6 core/cache-stats)
// ---------------------------------------------------------------------------

/**
 * Build a raw usage object with explicit per-component costs.
 * The existing `usage()` helper always sets cost.cacheRead/cacheWrite to 0,
 * which is insufficient for cache-miss cost precision tests.
 */
function usageRaw({
  input = 0,
  output = 0,
  cacheRead = 0,
  cacheWrite = 0,
  costInput = 0,
  costOutput = 0,
  costCacheRead = 0,
  costCacheWrite = 0,
} = {}) {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    cost: {
      total: costInput + costOutput + costCacheRead + costCacheWrite,
      input: costInput,
      output: costOutput,
      cacheRead: costCacheRead,
      cacheWrite: costCacheWrite,
    },
  };
}

test("cacheMisses: idle-gap miss is detected when the previous context was not served from cache", () => {
  // Turn 0: input=5000, cacheRead=2000 → promptTokens=7000, reportedCache=true
  // Turn 1 (10 min later): input=7000, cacheRead=0
  //   missedTokens = min(7000, 7000) - 0 = 7000 > 1024 → miss
  //   idleMs = 600 000 ms (10 min gap)
  const entries = [
    assistantEntry("a1", null, "2026-07-01T10:00:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usageRaw({
        input: 5000,
        output: 100,
        cacheRead: 2000,
        costInput: 0.015,
        costCacheRead: 0.002,
      }),
    }),
    assistantEntry("a2", "a1", "2026-07-01T10:10:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usageRaw({ input: 7000, output: 80, costInput: 0.021 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.equal(analysis.cacheMisses.missCount, 1, "should detect one miss");
  assert.equal(analysis.cacheMisses.missedTokens, 7000, "missedTokens = min(7000,7000) - 0");
  assert.equal(analysis.cacheMisses.worst.length, 1);
  assert.equal(
    analysis.cacheMisses.worst[0].turnIndex,
    1,
    "turnIndex is 0-based; second assistant message = index 1",
  );
  assert.equal(analysis.cacheMisses.worst[0].modelChanged, false);
  // idleMs = 10 min = 600 000 ms
  assert.equal(analysis.cacheMisses.worst[0].idleMs, 600_000);
  // paidPerToken = 0.021/7000 = 0.000003; readPerToken = 0 (no cacheRead, no priceSource)
  // missedCost = 7000 * 0.000003 = 0.021
  assert.ok(
    Math.abs(analysis.cacheMisses.missedCost - 0.021) < 1e-9,
    `missedCost should be ~0.021, got ${analysis.cacheMisses.missedCost}`,
  );
});

test("cacheMisses: model-change miss records modelChanged=true in the worst entry", () => {
  // Turn 0: anthropic/claude-3-5, cacheRead > 0 (reportedCache=true)
  // Turn 1: openai/gpt-4o, cacheRead=0 → miss with modelChanged=true
  const entries = [
    assistantEntry("a1", null, "2026-07-01T11:00:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usageRaw({ input: 4000, cacheRead: 3000, costInput: 0.012, costCacheRead: 0.003 }),
    }),
    assistantEntry("a2", "a1", "2026-07-01T11:01:00.000Z", {
      provider: "openai",
      model: "gpt-4o",
      usage: usageRaw({ input: 7000, costInput: 0.021 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.equal(analysis.cacheMisses.missCount, 1);
  // missedTokens = min(4000+3000, 7000) - 0 = 7000
  assert.equal(analysis.cacheMisses.worst[0].missedTokens, 7000);
  assert.equal(analysis.cacheMisses.worst[0].modelChanged, true, "model switch should be flagged");
  assert.equal(analysis.cacheMisses.worst[0].turnIndex, 1);
});

test("cacheMisses: compaction entry clears the prev baseline so no miss is detected across it", () => {
  // Turn 0: large prompt with cache activity (reportedCache=true)
  // Compaction entry → prev cleared
  // Turn 1: same size, no cacheRead → but prev is undefined, so no miss
  const entries = [
    assistantEntry("a1", null, "2026-07-01T12:00:00.000Z", {
      usage: usageRaw({ input: 5000, cacheRead: 2000 }),
    }),
    {
      type: "compaction",
      id: "comp1",
      parentId: "a1",
      timestamp: "2026-07-01T12:01:00.000Z",
    },
    assistantEntry("a2", "comp1", "2026-07-01T12:02:00.000Z", {
      usage: usageRaw({ input: 7000 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.equal(
    analysis.cacheMisses.missCount,
    0,
    "compaction should clear prev; no miss across it",
  );
  assert.equal(analysis.cacheMisses.missedTokens, 0);
  assert.equal(analysis.cacheMisses.worst.length, 0);
});

test("cacheMisses: branch_summary entry also clears prev baseline", () => {
  const entries = [
    assistantEntry("a1", null, "2026-07-01T13:00:00.000Z", {
      usage: usageRaw({ input: 5000, cacheRead: 2000 }),
    }),
    {
      type: "branch_summary",
      id: "bs1",
      parentId: "a1",
      timestamp: "2026-07-01T13:01:00.000Z",
    },
    assistantEntry("a2", "bs1", "2026-07-01T13:02:00.000Z", {
      usage: usageRaw({ input: 7000 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.equal(
    analysis.cacheMisses.missCount,
    0,
    "branch_summary should clear prev; no miss across it",
  );
});

test("cacheMisses: correctly ignores a miss when missedTokens does not exceed noise floor of 1024", () => {
  // prev.promptTokens = 5000 (input=3000, cacheRead=2000)
  // curr: input=3000, cacheRead=4500, promptTokens=7500
  //   missedTokens = min(5000, 7500) - 4500 = 5000 - 4500 = 500 ≤ 1024 → ignored
  const entries = [
    assistantEntry("a1", null, "2026-07-01T15:00:00.000Z", {
      usage: usageRaw({ input: 3000, cacheRead: 2000 }),
    }),
    assistantEntry("a2", "a1", "2026-07-01T15:01:00.000Z", {
      usage: usageRaw({ input: 3000, cacheRead: 4500 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.equal(analysis.cacheMisses.missCount, 0, "missedTokens=500 is at or below noise floor");
  assert.equal(analysis.cacheMisses.missedTokens, 0);
});

test("cacheMisses: first-turn has no prev so it produces no miss", () => {
  const entries = [
    assistantEntry("a1", null, "2026-07-01T16:00:00.000Z", {
      usage: usageRaw({ input: 8000, cacheRead: 0 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.equal(analysis.cacheMisses.missCount, 0, "no prev → no miss on first turn");
});

test("cacheMisses: two turns with no cache activity ever are not flagged (no-cache provider skip)", () => {
  // cacheRead+cacheWrite==0 on Turn 1, and prev.reportedCache==false → skip Turn 2.
  const entries = [
    assistantEntry("a1", null, "2026-07-01T16:30:00.000Z", {
      usage: usageRaw({ input: 8000 }), // no cacheRead/cacheWrite → reportedCache=false
    }),
    assistantEntry("a2", "a1", "2026-07-01T16:31:00.000Z", {
      usage: usageRaw({ input: 8000 }), // no cacheRead/cacheWrite AND prev.reportedCache==false → skip
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.equal(
    analysis.cacheMisses.missCount,
    0,
    "no-cache provider: skip when cacheRead+cacheWrite==0 and prev never reported cache",
  );
});

test("cache-warm usage entries contribute to totals and replace the previous cache-miss baseline", () => {
  const entries = [
    assistantEntry("a1", null, "2026-07-12T10:00:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usageRaw({
        input: 8000,
        output: 100,
        cacheRead: 2000,
        costInput: 0.008,
        costCacheRead: 0.002,
      }),
    }),
    {
      type: "usage",
      id: "warm-1",
      parentId: "a1",
      timestamp: "2026-07-12T10:01:00.000Z",
      kind: "cache_warm",
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: {
        ...usageRaw({
          output: 1,
          cacheRead: 12000,
          costCacheRead: 0.001,
        }),
        // A malformed/non-native count must not turn a cache_warm entry into an assistant turn.
        turns: 99,
        assistantMessages: 99,
      },
    },
    assistantEntry("a2", "warm-1", "2026-07-12T10:02:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usageRaw({ input: 12000, output: 80, costInput: 0.036 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries);

  assert.deepEqual(analysis.totals.primary, {
    inputTokens: 20000,
    outputTokens: 181,
    cacheReadTokens: 14000,
    cacheWriteTokens: 0,
    totalTokens: 34181,
    costUsd: 0.047,
    turns: 2,
    assistantMessages: 2,
  });
  assert.equal(
    analysis.primaryAssistant.timeline.length,
    2,
    "usage entries are not assistant turns",
  );
  assert.equal(analysis.primaryAssistant.usageCoverage.withUsage, 2);
  assert.deepEqual(analysis.primaryAssistant.assistantTurnUsage, {
    inputTokens: 20000,
    outputTokens: 180,
    cacheReadTokens: 2000,
    cacheWriteTokens: 0,
    totalTokens: 22180,
    costUsd: 0.046,
    turns: 2,
    assistantMessages: 2,
  });
  assert.deepEqual(analysis.primaryAssistant.cacheWarmUsage, {
    inputTokens: 0,
    outputTokens: 1,
    cacheReadTokens: 12000,
    cacheWriteTokens: 0,
    totalTokens: 12001,
    costUsd: 0.001,
    turns: 0,
    assistantMessages: 0,
  });
  assert.equal(analysis.primaryAssistant.cacheWarmRequestCount, 1);

  assert.equal(analysis.cacheMisses.missCount, 1);
  assert.equal(
    analysis.cacheMisses.missedTokens,
    12000,
    "the next request is compared with the warmed 12000-token prompt, not the older assistant request",
  );
  assert.equal(analysis.cacheMisses.worst[0].turnIndex, 1);
  assert.equal(analysis.cacheMisses.worst[0].idleMs, 60_000);
  assert.equal(analysis.cacheMisses.worst[0].modelChanged, false);
  assert.ok(Math.abs(analysis.cacheMisses.missedCost - 0.036) < 1e-9);
});

test("cacheMisses: modelRegistry-absent means readPerToken falls back to 0 (cost computed without cache-read discount)", () => {
  // Turn 0: cacheRead=2000 → reportedCache=true
  // Turn 1: cacheRead=0, no priceSource → readPerToken=0
  //   paidTokens=6000, paidPerToken = 0.018/6000 = 0.000003
  //   missedCost = 5000 * max(0, 0.000003 - 0) = 0.015
  const entries = [
    assistantEntry("a1", null, "2026-07-01T17:00:00.000Z", {
      usage: usageRaw({ input: 3000, cacheRead: 2000, costInput: 0.009, costCacheRead: 0.002 }),
    }),
    assistantEntry("a2", "a1", "2026-07-01T17:01:00.000Z", {
      // prev.promptTokens = 3000+2000 = 5000
      // curr.promptTokens = 6000+0 = 6000
      // missedTokens = min(5000, 6000) - 0 = 5000 > 1024 → miss
      // paidPerToken = 0.018/6000 = 0.000003
      // readPerToken = 0 (no cacheRead, no priceSource)
      // missedCost = 5000 * 0.000003 = 0.015
      usage: usageRaw({ input: 6000, costInput: 0.018 }),
    }),
  ];

  // analyzeSessionEntries without priceSource (absent = fallback to 0)
  const analysis = analyzeSessionEntries(entries);

  assert.equal(analysis.cacheMisses.missCount, 1);
  assert.equal(analysis.cacheMisses.missedTokens, 5000);
  assert.ok(
    Math.abs(analysis.cacheMisses.missedCost - 0.015) < 1e-9,
    `missedCost should be ~0.015 (read-rate 0 fallback), got ${analysis.cacheMisses.missedCost}`,
  );

  // With a modelRegistry that returns a cacheRead price, the discount is applied.
  const mockRegistry = {
    find(_provider, _modelId) {
      return { cost: { cacheRead: 0.3 } }; // 0.3 per million tokens
    },
  };
  const analysisWithRegistry = analyzeSessionEntries(entries, { priceSource: mockRegistry });
  // readPerToken = 0.3/1_000_000 = 0.0000003
  // missedCost = 5000 * max(0, 0.000003 - 0.0000003) = 5000 * 0.0000027 = 0.0135
  assert.ok(
    analysisWithRegistry.cacheMisses.missedCost < analysis.cacheMisses.missedCost,
    "with a priceSource, the cache-read discount reduces missedCost",
  );
  assert.ok(
    Math.abs(analysisWithRegistry.cacheMisses.missedCost - 0.0135) < 1e-9,
    `missedCost with registry should be ~0.0135, got ${analysisWithRegistry.cacheMisses.missedCost}`,
  );
});

test("cacheMisses: worst list is sorted by missedTokens descending and capped at 10", () => {
  // The final 4,000-token miss ranks third and displaces one of the two 1,200-token misses.
  const entries = [];
  const sizes = [10000, 5000, 9000, 3000, 8000, 2000, 7000, 1500, 6000, 1200, 4000, 8000];
  let parentId = null;
  let timestamp = Date.parse("2026-07-01T18:00:00.000Z");
  for (let i = 0; i < sizes.length; i++) {
    const id = `a${i}`;
    const isBaseline = i === 0;
    entries.push({
      type: "message",
      id,
      parentId,
      timestamp: new Date(timestamp).toISOString(),
      message: {
        role: "assistant",
        provider: "anthropic",
        model: "claude-3-5-sonnet",
        usage: usageRaw({
          input: sizes[i],
          cacheRead: isBaseline ? 5000 : 0,
          costInput: 0.001,
        }),
      },
    });
    parentId = id;
    timestamp += 60_000;
  }

  const analysis = analyzeSessionEntries(entries);

  assert.equal(analysis.cacheMisses.missCount, 11);
  assert.deepEqual(
    analysis.cacheMisses.worst.map((event) => event.missedTokens),
    [5000, 5000, 4000, 3000, 3000, 2000, 2000, 1500, 1500, 1200],
  );
});

test("cacheMisses: cacheReadInputTokens/cacheWriteInputTokens aliases produce same miss detection as cacheRead/cacheWrite", () => {
  // Regression for the cache-miss alias handling: the cache-miss path must recognise the
  // cacheReadInputTokens / cacheWriteInputTokens camelCase aliases, matching
  // the precedence normalizeUsage already uses.

  const entriesAlias = [
    // Turn 0: seed cache activity so prev.reportedCache=true.
    assistantEntry("a1", null, "2026-07-12T10:00:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: {
        input: 5000,
        output: 100,
        cacheReadInputTokens: 2000,
        cacheWriteInputTokens: 500,
      },
    }),
    // Turn 1: no cache → miss. Uses cacheReadInputTokens=0 (absent = 0).
    assistantEntry("a2", "a1", "2026-07-12T10:10:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: {
        input: 7500,
        output: 80,
        // No cacheReadInputTokens / cacheWriteInputTokens → miss
      },
    }),
  ];

  // Equivalent entries using the canonical cacheRead/cacheWrite keys (reference).
  const entriesCanonical = [
    assistantEntry("a1", null, "2026-07-12T10:00:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: {
        input: 5000,
        output: 100,
        cacheRead: 2000,
        cacheWrite: 500,
      },
    }),
    assistantEntry("a2", "a1", "2026-07-12T10:10:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: {
        input: 7500,
        output: 80,
      },
    }),
  ];

  const aliasAnalysis = analyzeSessionEntries(entriesAlias);
  const canonicalAnalysis = analyzeSessionEntries(entriesCanonical);

  // Both should detect exactly 1 miss.
  assert.equal(
    aliasAnalysis.cacheMisses.missCount,
    1,
    "cacheReadInputTokens/cacheWriteInputTokens aliases: should detect 1 miss",
  );
  assert.equal(
    aliasAnalysis.cacheMisses.missCount,
    canonicalAnalysis.cacheMisses.missCount,
    "alias and canonical keys must produce the same missCount",
  );
  assert.equal(
    aliasAnalysis.cacheMisses.missedTokens,
    canonicalAnalysis.cacheMisses.missedTokens,
    "alias and canonical keys must produce the same missedTokens",
  );

  // Turn 0 baseline: promptTokens = 5000 + 2000 + 500 = 7500; reportedCache = true.
  // Turn 1: promptTokens = 7500; cacheRead = 0.
  // missedTokens = min(7500, 7500) - 0 = 7500.
  assert.equal(
    aliasAnalysis.cacheMisses.missedTokens,
    7500,
    "missedTokens should be 7500 when cacheReadInputTokens/cacheWriteInputTokens are read correctly",
  );
});

test("cacheMisses: analyzeCurrentSessionUsage accepts optional priceSource and forwards it", () => {
  const entries = [
    assistantEntry("a1", null, "2026-07-01T19:00:00.000Z", {
      usage: usageRaw({ input: 5000, cacheRead: 2000 }),
    }),
    assistantEntry("a2", "a1", "2026-07-01T19:01:00.000Z", {
      usage: usageRaw({ input: 7000, costInput: 0.021 }),
    }),
  ];

  const sessionManager = {
    getEntries: () => entries,
    getHeader: () => ({ id: "sess-cm", timestamp: "2026-07-01T19:00:00.000Z" }),
    getLeafId: () => "a2",
    getSessionName: () => "Cache miss test",
  };

  // Without priceSource: readPerToken = 0
  const analysisWithout = analyzeCurrentSessionUsage(sessionManager, []);
  assert.equal(analysisWithout.cacheMisses.missCount, 1);

  const registry = {
    find(_provider, _model) {
      return { cost: { cacheRead: 0.3 } };
    },
  };

  // With priceSource (passed as third arg): discount applied
  const analysisWith = analyzeCurrentSessionUsage(sessionManager, [], registry);
  assert.equal(analysisWith.cacheMisses.missCount, 1);
  // The registry discounts 7,000 tokens at $0.30 per million.
  assert.ok(Math.abs(analysisWithout.cacheMisses.missedCost - 0.021) < 1e-9);
  assert.ok(Math.abs(analysisWith.cacheMisses.missedCost - 0.0189) < 1e-9);
});

// ---------------------------------------------------------------------------
// observedLatency tests (ts-j1k4)
// ---------------------------------------------------------------------------

test("analyzeSessionEntries populates observedLatency on byTool entries when toolCallIds match, and does not change token or cost values", () => {
  // Entries where call-side toolCallId matches result-side toolCallId.
  // bash: result at +2s (2000ms). read: result at +15s (15000ms).
  const entries = [
    userEntry("u1", null, "2026-07-10T10:00:00.000Z", "user prompt"),
    {
      type: "message",
      id: "a1",
      parentId: "u1",
      timestamp: "2026-07-10T10:00:10.000Z",
      message: {
        role: "assistant",
        provider: "openai",
        model: "gpt-5",
        stopReason: "tool_use",
        content: [
          {
            type: "toolCall",
            toolCallId: "tc-bash-1",
            name: "bash",
            arguments: { command: "echo hi" },
          },
          {
            type: "toolCall",
            toolCallId: "tc-read-1",
            name: "read",
            arguments: { path: "/tmp/file" },
          },
        ],
        usage: usage({ input: 100, output: 20, cost: 0.3 }),
      },
    },
    {
      type: "message",
      id: "tr1",
      parentId: "a1",
      timestamp: "2026-07-10T10:00:12.000Z",
      message: {
        role: "toolResult",
        toolName: "bash",
        toolCallId: "tc-bash-1",
        isError: false,
        content: [{ type: "text", text: "hi" }],
      },
    },
    {
      type: "message",
      id: "tr2",
      parentId: "tr1",
      timestamp: "2026-07-10T10:00:25.000Z",
      message: {
        role: "toolResult",
        toolName: "read",
        toolCallId: "tc-read-1",
        isError: false,
        content: [{ type: "text", text: "file content" }],
      },
    },
    assistantEntry("a2", "tr2", "2026-07-10T10:00:30.000Z", {
      text: "Done.",
      usage: usage({ input: 50, output: 10, cost: 0.1 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries, { activeLeafId: "a2" });

  // Token and cost values must not change as a result of adding latency.
  assert.equal(analysis.totals.primary.totalTokens, 180, "primary totalTokens unchanged");
  assert.equal(analysis.totals.primary.inputTokens, 150, "primary inputTokens unchanged");
  assert.equal(analysis.totals.primary.outputTokens, 30, "primary outputTokens unchanged");
  assert.ok(Math.abs(analysis.totals.primary.costUsd - 0.4) < 1e-9, "primary costUsd unchanged");

  // bash should have a 2000ms observed latency.
  const bashTool = analysis.tools.byTool.find((t) => t.toolName === "bash");
  assert.ok(bashTool, "bash tool present in byTool");
  assert.ok(bashTool.observedLatency, "bash tool has observedLatency");
  assert.equal(bashTool.observedLatency.pairedCount, 1, "bash: 1 paired call");
  assert.equal(bashTool.observedLatency.medianMs, 2000, "bash: median 2000ms");
  assert.equal(bashTool.observedLatency.maxMs, 2000, "bash: max 2000ms");

  // read should have a 15000ms observed latency.
  const readTool = analysis.tools.byTool.find((t) => t.toolName === "read");
  assert.ok(readTool, "read tool present in byTool");
  assert.ok(readTool.observedLatency, "read tool has observedLatency");
  assert.equal(readTool.observedLatency.pairedCount, 1, "read: 1 paired call");
  assert.equal(readTool.observedLatency.medianMs, 15000, "read: median 15000ms");
  assert.equal(readTool.observedLatency.maxMs, 15000, "read: max 15000ms");
});

test("analyzeSessionEntries computes median observedLatency correctly across multiple pairs for the same tool", () => {
  // Three bash calls from the same assistant turn:
  // tc1 result at +1s (1000ms), tc2 at +3s (3000ms), tc3 at +5s (5000ms).
  // Sorted: [1000, 3000, 5000] → median at floor((3-1)/2)=1 → 3000ms.
  const entries = [
    userEntry("u1", null, "2026-07-10T11:00:00.000Z", "user prompt"),
    {
      type: "message",
      id: "a1",
      parentId: "u1",
      timestamp: "2026-07-10T11:00:00.000Z",
      message: {
        role: "assistant",
        provider: "anthropic",
        model: "claude-4",
        stopReason: "tool_use",
        content: [
          { type: "toolCall", toolCallId: "tc1", name: "bash", arguments: { command: "echo 1" } },
          { type: "toolCall", toolCallId: "tc2", name: "bash", arguments: { command: "echo 2" } },
          { type: "toolCall", toolCallId: "tc3", name: "bash", arguments: { command: "echo 3" } },
        ],
        usage: usage({ input: 100, output: 10, cost: 0.2 }),
      },
    },
    {
      type: "message",
      id: "tr1",
      parentId: "a1",
      timestamp: "2026-07-10T11:00:01.000Z",
      message: {
        role: "toolResult",
        toolName: "bash",
        toolCallId: "tc1",
        isError: false,
        content: [{ type: "text", text: "1" }],
      },
    },
    {
      type: "message",
      id: "tr2",
      parentId: "tr1",
      timestamp: "2026-07-10T11:00:03.000Z",
      message: {
        role: "toolResult",
        toolName: "bash",
        toolCallId: "tc2",
        isError: false,
        content: [{ type: "text", text: "2" }],
      },
    },
    {
      type: "message",
      id: "tr3",
      parentId: "tr2",
      timestamp: "2026-07-10T11:00:05.000Z",
      message: {
        role: "toolResult",
        toolName: "bash",
        toolCallId: "tc3",
        isError: false,
        content: [{ type: "text", text: "3" }],
      },
    },
    assistantEntry("a2", "tr3", "2026-07-10T11:00:10.000Z", {
      text: "done.",
      usage: usage({ input: 50, output: 5, cost: 0.1 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries, { activeLeafId: "a2" });
  const bashTool = analysis.tools.byTool.find((t) => t.toolName === "bash");
  assert.ok(bashTool?.observedLatency, "bash tool has observedLatency");
  assert.equal(bashTool.observedLatency.pairedCount, 3, "3 paired calls");
  assert.equal(bashTool.observedLatency.medianMs, 3000, "median is middle value (3000ms)");
  assert.equal(bashTool.observedLatency.maxMs, 5000, "max is largest value (5000ms)");
});

test("analyzeSessionEntries leaves observedLatency absent when no toolCallId pairs match", () => {
  // The standard toolResultEntry helper uses mismatched IDs (${id}-call vs the call's id),
  // so pairToolCalls finds no pairs. observedLatency must be absent in that case.
  const entries = [
    assistantEntry("a1", null, "2026-07-10T12:00:00.000Z", {
      stopReason: "tool_use",
      content: [
        { type: "toolCall", id: "call-bash-1", name: "bash", arguments: { command: "ls" } },
      ],
      usage: usage({ input: 50, output: 5, cost: 0.1 }),
    }),
    toolResultEntry("tr1", "a1", "2026-07-10T12:00:01.000Z", "bash", {}, false, "ok"),
    assistantEntry("a2", "tr1", "2026-07-10T12:00:05.000Z", {
      text: "done.",
      usage: usage({ input: 30, output: 5, cost: 0.05 }),
    }),
  ];
  const analysis = analyzeSessionEntries(entries, { activeLeafId: "a2" });
  const bashTool = analysis.tools.byTool.find((t) => t.toolName === "bash");
  assert.ok(bashTool, "bash tool is present");
  assert.equal(
    bashTool.observedLatency,
    undefined,
    "observedLatency is absent when no toolCallId pairs match",
  );
  // Token values must still be correct.
  assert.equal(analysis.totals.primary.totalTokens, 90, "totalTokens unchanged");
});

// --- Subagent usage dedupe across duplicate views of the same run ---

const CHILD_USAGE = {
  input: 100,
  output: 20,
  cacheRead: 0,
  cacheWrite: 0,
  totalTokens: 120,
  cost: { total: 0.5 },
};
const PRIMARY_USAGE = {
  ...CHILD_USAGE,
  input: 10,
  output: 5,
  totalTokens: 15,
  cost: { total: 0.1 },
};

const resultsView = () => [
  {
    agent: "worker",
    task: "synthetic task",
    exitCode: 0,
    usage: { ...CHILD_USAGE, turns: 1 },
    model: "m-child",
    artifactPaths: {},
    sessionFile: "/tmp/synthetic/child.jsonl",
    toolCalls: [],
  },
];

function analyzeSubagentSession(details, { resultUsage, extra = [] } = {}) {
  return analyzeSessionEntries(
    [
      {
        type: "message",
        id: "a1",
        parentId: null,
        timestamp: "2026-05-01T10:00:00Z",
        message: {
          role: "assistant",
          provider: "p",
          model: "m",
          stopReason: "toolUse",
          content: [{ type: "toolCall", id: "tc1", name: "subagent", arguments: {} }],
          usage: PRIMARY_USAGE,
        },
      },
      {
        type: "message",
        id: "r1",
        parentId: "a1",
        timestamp: "2026-05-01T10:00:05Z",
        message: {
          role: "toolResult",
          toolCallId: "tc1",
          toolName: "subagent",
          isError: false,
          content: [{ type: "text", text: "ok" }],
          details,
          usage: resultUsage,
        },
      },
      ...extra,
    ],
    {},
  );
}

test("compaction and branch_summary usage is non-turn primary spend", () => {
  const base = analyzeSubagentSession({ results: resultsView() });
  const report = analyzeSubagentSession(
    { results: resultsView() },
    {
      extra: [
        {
          type: "compaction",
          id: "c1",
          parentId: "r1",
          timestamp: "2026-05-01T10:01:00Z",
          summary: "s",
          usage: CHILD_USAGE,
        },
        {
          type: "branch_summary",
          id: "b1",
          parentId: "c1",
          timestamp: "2026-05-01T10:02:00Z",
          summary: "s",
          usage: CHILD_USAGE,
        },
      ],
    },
  );
  assert.equal(report.totals.primary.totalTokens, base.totals.primary.totalTokens + 240);
  assert.equal(report.totals.combined.totalTokens, base.totals.combined.totalTokens + 240);
  assert.equal(report.totals.primary.turns, base.totals.primary.turns);
  assert.equal(report.totals.primary.assistantMessages, base.totals.primary.assistantMessages);
  assert.equal(report.primaryAssistant.summaryUsage.totalTokens, 240);
  assert.equal(report.primaryAssistant.summaryUsage.costUsd, 1);
  assert.equal(report.primaryAssistant.summaryUsage.turns, 0);
  assert.equal(report.primaryAssistant.cacheWarmUsage.totalTokens, 0);
  assert.equal(base.primaryAssistant.summaryUsage.totalTokens, 0);
});

// --- Gap 1: every session `usage` entry counts, not only cache_warm ---

const usageEntry = (id, parentId, kind, extra = {}) => ({
  type: "usage",
  id,
  parentId,
  timestamp: "2026-05-01T10:03:00Z",
  kind,
  provider: "anthropic",
  model: "claude-x",
  usage: {
    input: 30,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 40,
    cost: { total: 0.2 },
  },
  ...extra,
});

test("non-cache_warm usage entries count toward primary totals and model attribution", () => {
  const base = analyzeSubagentSession({ results: resultsView() });
  const report = analyzeSubagentSession(
    { results: resultsView() },
    {
      extra: [
        usageEntry("u1", "r1", "subagent", { note: "agent-workflow-audit" }),
        usageEntry("u2", "u1", "subagent", { note: "agent-workflow-audit" }),
        usageEntry("u3", "u2", "title-gen"),
        usageEntry("u4", "u3", "cache_warm"),
      ],
    },
  );

  // 3 other-kind entries (120 tokens) + 1 cache_warm (40) on top of the base primary spend.
  assert.equal(report.totals.primary.totalTokens, base.totals.primary.totalTokens + 160);
  assert.equal(report.totals.primary.turns, base.totals.primary.turns);
  assert.equal(report.totals.primary.assistantMessages, base.totals.primary.assistantMessages);
  assert.equal(report.primaryAssistant.cacheWarmUsage.totalTokens, 40);
  assert.equal(report.primaryAssistant.cacheWarmRequestCount, 1);
  assert.equal(report.primaryAssistant.otherUsage.totalTokens, 120);
  assert.ok(Math.abs(report.primaryAssistant.otherUsage.costUsd - 0.6) < 1e-9);

  const labels = report.primaryAssistant.otherUsageByKind.map((bucket) => [
    bucket.label,
    bucket.entryCount,
    bucket.usage.totalTokens,
    bucket.provider,
    bucket.modelId,
  ]);
  assert.deepEqual(labels, [
    ["subagent: agent-workflow-audit", 2, 80, "anthropic", "claude-x"],
    ["title-gen", 1, 40, "anthropic", "claude-x"],
  ]);

  const model = report.primaryAssistant.models.find((m) => m.key === "anthropic/claude-x");
  assert.equal(model.usage.totalTokens, 160);
  assert.equal(model.usage.turns, 0);
});

test("non-warm usage adds spend without replacing the assistant cache baseline", () => {
  const report = analyzeSessionEntries([
    assistantEntry("a1", null, "2026-05-01T10:00:00Z", {
      usage: usageRaw({ input: 3000, cacheRead: 2000 }),
    }),
    usageEntry("u1", "a1", "title-gen", {
      timestamp: "2026-05-01T10:03:00Z",
      usage: usageRaw({ input: 12000, costInput: 0.05 }),
    }),
    assistantEntry("a2", "u1", "2026-05-01T10:10:00Z", {
      usage: usageRaw({ input: 8000, costInput: 0.02 }),
    }),
  ]);

  assert.equal(report.totals.primary.totalTokens, 25000);
  assert.ok(Math.abs(report.totals.primary.costUsd - 0.07) < 1e-9);
  assert.equal(report.cacheMisses.missCount, 1);
  assert.equal(report.cacheMisses.missedTokens, 5000);
  assert.equal(report.cacheMisses.worst[0].idleMs, 600_000);
  assert.equal(report.cacheMisses.worst[0].modelChanged, false);
});

// --- Gap 2: ToolResultMessage.usage is nested tool spend, without double counting ---

test("tool-result usage is attributed to the tool name and added to combined totals", () => {
  const report = analyzeSessionEntries(
    [
      assistantEntry("a1", null, "2026-05-01T10:00:00Z", {
        content: [{ type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } }],
        usage: usage({ input: 10, output: 5, cost: 0.1 }),
      }),
      {
        ...toolResultEntry("r1", "a1", "2026-05-01T10:00:01Z", "bash", undefined),
        message: {
          ...toolResultEntry("r1", "a1", "2026-05-01T10:00:01Z", "bash", undefined).message,
          usage: {
            input: 7,
            output: 3,
            cacheRead: 0,
            cacheWrite: 0,
            totalTokens: 10,
            cost: { total: 0.05 },
          },
        },
      },
    ],
    {},
  );

  assert.equal(report.totals.toolResults.totalTokens, 10);
  assert.equal(report.totals.toolResults.costUsd, 0.05);
  assert.equal(report.totals.toolResults.assistantMessages, 0);
  assert.equal(report.totals.primary.totalTokens, 15);
  assert.equal(report.totals.combined.totalTokens, 25);
  assert.ok(Math.abs(report.totals.combined.costUsd - 0.15) < 1e-9);
  const bash = report.tools.byTool.find((tool) => tool.toolName === "bash");
  assert.equal(bash.nestedUsage.totalTokens, 10);
  assert.equal(bash.nestedUsageResultCount, 1);
});

test("combined totals agree with Pi session totals across assistant, usage, summary, and tool usage", () => {
  const piTotal = (u) => u.input + u.output + u.cacheRead + u.cacheWrite;
  const mk = (input, output, cost) => ({
    input,
    output,
    cacheRead: 5,
    cacheWrite: 2,
    totalTokens: input + output + 7,
    cost: { total: cost },
  });
  const assistantUsage = mk(100, 50, 1);
  const warmUsage = mk(0, 0, 0.1);
  const otherUsage = mk(20, 10, 0.2);
  const summaryUsage = mk(40, 20, 0.4);
  const toolUsage = mk(8, 4, 0.08);
  const report = analyzeSessionEntries(
    [
      assistantEntry("a1", null, "2026-05-01T10:00:00Z", { usage: assistantUsage }),
      usageEntry("u1", "a1", "cache_warm", { usage: warmUsage }),
      usageEntry("u2", "u1", "subagent", { note: "x", usage: otherUsage }),
      {
        type: "compaction",
        id: "c1",
        parentId: "u2",
        timestamp: "2026-05-01T10:04:00Z",
        summary: "s",
        usage: summaryUsage,
      },
      {
        type: "message",
        id: "r1",
        parentId: "c1",
        timestamp: "2026-05-01T10:05:00Z",
        message: {
          role: "toolResult",
          toolCallId: "t1",
          toolName: "bash",
          isError: false,
          content: [{ type: "text", text: "ok" }],
          usage: toolUsage,
        },
      },
    ],
    {},
  );
  const all = [assistantUsage, warmUsage, otherUsage, summaryUsage, toolUsage];
  assert.equal(
    report.totals.combined.totalTokens,
    all.reduce((sum, u) => sum + piTotal(u), 0),
  );
  assert.ok(
    Math.abs(report.totals.combined.costUsd - all.reduce((sum, u) => sum + u.cost.total, 0)) < 1e-9,
  );
});

test("sibling branches contribute no spend and no cache-miss baseline", () => {
  const entries = [
    userEntry("u1", null, "2026-06-16T00:00:00Z", "hi"),
    assistantEntry("a1", "u1", "2026-06-16T00:00:01Z", {
      usage: usage({ input: 10, output: 5, cost: 0.1 }),
    }),
    assistantEntry("sib", "u1", "2026-06-16T00:00:02Z", {
      usage: usage({ input: 5000, output: 5, cacheRead: 50000, cost: 9 }),
    }),
    assistantEntry("a2", "a1", "2026-06-16T00:00:03Z", {
      usage: usage({ input: 4000, output: 5, cost: 0.2 }),
    }),
  ];
  const analysis = analyzeSessionEntries(entries, { activeLeafId: "a2" });
  assert.equal(analysis.totals.combined.totalTokens, 15 + 4005);
  assert.equal(analysis.session.branchEntryCount, 3);
  assert.equal(analysis.session.entryCount, 4);
  assert.equal(analysis.session.assistantTurnsOffActiveBranch, 1);
  assert.equal(analysis.cacheMisses.missCount, 0);
});

test("assistant spend is grouped by responseModel ?? model and tokens use Pi's component sum", () => {
  const entry = assistantEntry("a1", null, "2026-06-16T00:00:00Z", {
    model: "requested-model",
    usage: {
      ...usage({ input: 10, output: 5, cacheRead: 3, cacheWrite: 2, cost: 0.1 }),
      totalTokens: 999,
    },
  });
  entry.message.responseModel = "served-model";
  const analysis = analyzeSessionEntries([entry], { activeLeafId: "a1" });
  assert.equal(analysis.totals.primary.totalTokens, 20);
  assert.deepEqual(
    analysis.primaryAssistant.models.map((model) => model.modelId),
    ["served-model"],
  );
  assert.equal(analysis.primaryAssistant.timeline[0].modelId, "served-model");
});

test("an explicit null leaf (navigated to root) analyzes an empty branch with zero spend", () => {
  const entries = [
    assistantEntry("a1", null, "2026-06-16T00:00:00Z", {
      usage: usage({ input: 100, output: 20, cost: 0.5 }),
    }),
  ];
  const analysis = analyzeSessionEntries(entries, { activeLeafId: null });
  assert.equal(analysis.session.scope, "empty-root");
  assert.equal(analysis.session.branchEntryCount, 0);
  assert.equal(analysis.totals.combined.totalTokens, 0);
  assert.equal(analysis.primaryAssistant.timeline.length, 0);
});

test("an unknown leaf id fails closed instead of analyzing every entry", () => {
  const entries = [
    assistantEntry("a1", null, "2026-06-16T00:00:00Z", {
      usage: usage({ input: 100, output: 20, cost: 0.5 }),
    }),
  ];
  const analysis = analyzeSessionEntries(entries, { activeLeafId: "missing" });
  assert.equal(analysis.session.scope, "unknown-leaf");
  assert.equal(analysis.totals.combined.totalTokens, 0);
  assert.equal(analysis.primaryAssistant.timeline.length, 0);
  // No leaf supplied at all (direct callers) still analyzes the whole list.
  const whole = analyzeSessionEntries(entries);
  assert.equal(whole.session.scope, "whole-session");
  assert.equal(whole.totals.combined.totalTokens, 120);
});

test("native usage totals are the component sum even when all components are zero", () => {
  const entries = [
    {
      type: "usage",
      id: "u1",
      parentId: null,
      timestamp: "2026-06-16T00:00:00Z",
      kind: "title-gen",
      usage: {
        input: 0,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: 999,
        cost: { total: 0 },
      },
    },
    {
      type: "usage",
      id: "u2",
      parentId: "u1",
      timestamp: "2026-06-16T00:00:01Z",
      kind: "title-gen",
      usage: {
        input: 3,
        output: 4,
        cacheRead: 1,
        cacheWrite: 2,
        totalTokens: 999,
        cost: { total: 0 },
      },
    },
  ];
  const analysis = analyzeSessionEntries(entries, { activeLeafId: "u2" });
  assert.equal(analysis.totals.primary.totalTokens, 10);
});

test("display separators cannot merge distinct models or usage kinds", () => {
  const timestamp = "2026-06-15T14:00:00Z";
  const record = (kind, note, provider, model, input) => ({
    type: "usage",
    id: String(input),
    parentId: null,
    timestamp,
    kind,
    note,
    provider,
    model,
    usage: { input },
  });
  const result = analyzeSessionEntries([
    record("x: y", undefined, "p", "m", 8),
    record("x", "y", "p", "m", 4),
    record("x", "y", "p", "m", 2),
    record("x", "y", undefined, "p/m", 1),
  ]);
  assert.deepEqual(
    result.primaryAssistant.models.map((m) => [m.provider, m.modelId, m.usage.totalTokens]),
    [
      ["p", "m", 14],
      [undefined, "p/m", 1],
    ],
  );
  assert.deepEqual(
    result.primaryAssistant.otherUsageByKind.map((b) => [
      b.kind,
      b.note,
      b.entryCount,
      b.usage.totalTokens,
    ]),
    [
      ["x: y", undefined, 1, 8],
      ["x", "y", 2, 6],
      ["x", "y", 1, 1],
    ],
  );
  assert.equal(result.totals.combined.totalTokens, 15);
});

test("cache misses distinguish model switches with identical slash-separated labels", () => {
  const result = analyzeSessionEntries([
    assistantEntry("a", null, "2026-06-15T14:00:00Z", {
      provider: "a/b",
      model: "c",
      usage: { cacheRead: 3000 },
    }),
    assistantEntry("b", "a", "2026-06-15T14:00:01Z", {
      provider: "a",
      model: "b/c",
      usage: { input: 3000 },
    }),
  ]);
  assert.equal(result.cacheMisses.worst[0].modelChanged, true);
});

test("native MCP names identify direct calls in logs without source metadata", async () => {
  const { getMcpToolKind } = await import("../extensions/token-report/mcp-tools.ts");
  const name = "mcp__test__tool";
  const { tools } = analyzeSessionEntries([
    assistantEntry("a", null, "2026-06-15T14:00:00Z", {
      content: [{ type: "toolCall", id: "t", name, arguments: {} }],
    }),
  ]);
  assert.equal(tools.mcpCalls, 1);
  assert.equal(tools.bySource[0].source.kind, "mcp-direct");
  assert.equal(getMcpToolKind(name, { sourceInfo: { source: "/projects/mcp/other" } }), undefined);
  for (const other of ["mcp__", "my_mcp__tool", "mcpish"])
    assert.equal(getMcpToolKind(other), undefined);
});

test("routed replies use the served model for spend and cache continuity", () => {
  const a = assistantEntry("a", null, "2026-07-01T11:00:00Z", {
    model: "router",
    usage: usageRaw({ input: 4000, cacheRead: 3000 }),
  });
  const b = assistantEntry("b", "a", "2026-07-01T11:01:00Z", {
    model: "router",
    usage: usageRaw({ input: 7000, costInput: 0.021 }),
  });
  a.message.responseModel = "served-a";
  b.message.responseModel = "served-a";
  b.message.model = "another-route";
  assert.equal(analyzeSessionEntries([a, b]).cacheMisses.worst[0].modelChanged, false);
  b.message.model = "router";
  b.message.responseModel = "served-b";
  const analysis = analyzeSessionEntries([a, b]);
  assert.equal(analysis.cacheMisses.worst[0].modelChanged, true);
  assert.deepEqual(
    analysis.primaryAssistant.timeline.map((turn) => turn.modelId),
    ["served-a", "served-b"],
  );
});

test("primary totals equal the disjoint buckets including turns without usage", () => {
  const a = analyzeSessionEntries([
    assistantEntry("a", null, "t"),
    { type: "usage", id: "u", parentId: "a", kind: "other", usage: { input: 7, costUsd: 1 } },
    { type: "branch_summary", id: "s", parentId: "u", usage: { output: 3, costUsd: 2 } },
  ]);
  for (const key of ["totalTokens", "costUsd", "turns", "assistantMessages"])
    assert.equal(
      a.totals.primary[key],
      ["assistantTurnUsage", "cacheWarmUsage", "summaryUsage", "otherUsage"].reduce(
        (sum, k) => sum + a.primaryAssistant[k][key],
        0,
      ),
    );
  assert.equal(a.totals.primary.turns, 1);
  assert.equal(a.totals.primary.totalTokens, 10);
});

test("toolName-only calls count without timestamps and unnamed calls do not fabricate latency", () => {
  const a = assistantEntry("a", null, undefined, {
    content: [
      { type: "toolCall", toolName: "mcp", toolCallId: "a" },
      { type: "toolCall", id: "missing-name" },
    ],
  });
  const report = analyzeSessionEntries([a]);
  assert.equal(report.tools.totalCalls, 1);
  assert.equal(report.tools.mcpProxyCalls, 1);
  assert.equal(report.primaryAssistant.timeline[0].toolCalls.mcp, 1);
  assert.equal(report.tools.byTool[0].observedLatency, undefined);
});

test("delayed tool results share one call owner even with reused IDs", () => {
  const call = (id, name) => ({
    role: "assistant",
    content: [{ type: "toolCall", id, name, arguments: {} }],
  });
  const result = (toolName) => ({
    role: "toolResult",
    toolCallId: "r",
    toolName,
    isError: true,
    content: [],
    usage: { input: 7 },
  });
  const messages = [
    call("r", "read"),
    call("b", "bash"),
    result("bash"),
    call("r", "read"),
    result(),
  ];
  const entries = messages.map((message, i) => ({
    type: "message",
    id: String(i),
    parentId: i ? String(i - 1) : null,
    timestamp: new Date(i * 1000).toISOString(),
    message,
  }));
  const r = analyzeSessionEntries(entries);
  const errors = (report) => report.primaryAssistant.timeline.map((t) => t.toolResults.errors);
  assert.deepEqual(errors(r), [1, 0, 1]);
  const read = r.tools.byTool.find((t) => t.toolName === "read");
  assert.equal(read.observedLatency.pairedCount, 2);
  assert.equal(read.nestedUsage.totalTokens, 14);
  assert.equal(read.resultCount, 2);
  assert.equal(r.tools.byTool.find((t) => t.toolName === "bash").errorCount, 0);
  const untimed = analyzeSessionEntries(entries.map((e) => ({ ...e, timestamp: undefined })));
  assert.deepEqual(errors(untimed), [1, 0, 1]);
});

test("native MCP resources and server calls retain attribution with or without the built-in catalog", () => {
  const names = [
    "mcp__test__lookup",
    "list_mcp_resources",
    "list_mcp_resource_templates",
    "read_mcp_resource",
  ];
  const entry = assistantEntry("a", null, "t", {
    content: names.map((name, i) => ({ type: "toolCall", id: String(i), name, arguments: {} })),
  });
  for (const toolCatalog of [
    [],
    names.map((name) => ({ name, sourceInfo: { path: "builtin:mcp", source: "builtin" } })),
  ]) {
    const result = analyzeSessionEntries([entry], { toolCatalog });
    assert.equal(result.tools.mcpCalls, 4);
    assert.equal(result.tools.bySource[0].source.kind, "mcp-direct");
  }
});

test("cache idle time tracks provider requests even when entries were saved later", () => {
  const a = assistantEntry("a", null, "2026-07-01T11:00:00Z", {
    usage: usageRaw({ input: 4000, cacheRead: 3000 }),
  });
  const b = assistantEntry("b", "a", "2026-07-01T11:01:00Z", { usage: usageRaw({ input: 7000 }) });
  a.message.timestamp = 0;
  b.message.timestamp = 1000;
  assert.equal(analyzeSessionEntries([a, b]).cacheMisses.worst[0].idleMs, 1000);
});

test("numeric tool timestamps work without entry timestamps", async () => {
  const { pairToolCalls } = await import("../extensions/token-report/tool-pairing.ts");
  const a = assistantEntry("a", null, undefined, {
    content: [{ type: "toolCall", id: "b-call", name: "read" }],
  });
  const b = toolResultEntry("b", "a", undefined, "read");
  a.message.timestamp = 0;
  b.message.timestamp = 125;
  assert.equal(pairToolCalls([a, b]).toolPairs[0].observedLatencyMs, 125);
});

test("tool latency runs between entry times and excludes the model's reply time", async () => {
  const { pairToolCalls } = await import("../extensions/token-report/tool-pairing.ts");
  // The request starts 10s before the reply is finished and saved.
  const a = assistantEntry("a", null, "2026-07-01T11:00:10.000Z", {
    content: [{ type: "toolCall", id: "b-call", name: "read" }],
  });
  const b = toolResultEntry("b", "a", "2026-07-01T11:00:12.000Z", "read");
  a.message.timestamp = Date.parse("2026-07-01T11:00:00.000Z");
  b.message.timestamp = Date.parse("2026-07-01T11:00:11.900Z");
  assert.equal(pairToolCalls([a, b]).toolPairs[0].observedLatencyMs, 2000);
});

test("overlapping IDs do not invalidate later sequential reuse", async () => {
  const { pairToolCalls } = await import("../extensions/token-report/tool-pairing.ts");
  const entries = Array.from("ccrrcr", (kind, i) => ({
    type: "message",
    message: {
      timestamp: i,
      ...(kind === "c"
        ? { role: "assistant", content: [{ type: "toolCall", id: "r", name: "read" }] }
        : { role: "toolResult", toolCallId: "r" }),
    },
  }));
  const result = pairToolCalls(entries);
  assert.equal(result.duplicateToolCallIdCount, 1);
  assert.equal(result.owners.size, 1);
  assert.equal(result.owners.get(entries[5]).entry, entries[4]);
  assert.equal(result.toolPairs.length, 1);
  assert.equal(result.unmatchedToolCallCount, 2);
  assert.equal(result.unmatchedToolResultCount, 2);
});

test("PowerShell is native even when excluded by the developer allowlist", () => {
  const a = assistantEntry("a", null, "t", {
    content: [{ type: "toolCall", id: "ps", name: "powershell" }],
  });
  const result = analyzeSessionEntries([a], {
    toolCatalog: [{ name: "powershell", sourceInfo: { source: "builtin" } }],
  });
  assert.equal(result.tools.bySource[0].source.kind, "built-in");
});

test("image payloads use the shared estimate without charging for base64", async () => {
  const { IMAGE_TOKEN_ESTIMATE } = await import("../shared/token-estimate/token-estimate.ts");
  const e = toolResultEntry("r", null, "t", "read", {}, false, "abc");
  e.message.content.push({ type: "image", mimeType: "image/png", data: "A".repeat(4444) });
  assert.equal(analyzeSessionEntries([e]).tools.bySource[0].approxTokens, 1 + IMAGE_TOKEN_ESTIMATE);
});
