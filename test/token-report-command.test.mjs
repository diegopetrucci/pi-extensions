import assert from "node:assert/strict";
import { readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import test from "node:test";

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import {
  assistantEntry,
  userEntry,
  toolResultEntry,
  usage,
  toolCatalog,
  createSecretBearingSession,
} from "./support/token-report-fixtures.mjs";

import {
  __testing,
  buildTokensReportHtml,
  createTokensCommandHandler,
} from "../extensions/token-report/report.ts";
import { analyzeSessionEntries } from "../extensions/token-report/tokens-analyzer.ts";

function makeTempDir(prefix, t) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function createPiHarness(allTools = []) {
  return {
    getAllTools() {
      return allTools;
    },
  };
}

function createCommandContext({ sessionDir, entries, leafId = entries.at(-1)?.id ?? null }) {
  const notifications = [];
  const sessionFile = join(sessionDir, "session.jsonl");
  return {
    notifications,
    ctx: {
      hasUI: true,
      mode: "tui",
      ui: {
        notify(message, type) {
          notifications.push({ message, type });
        },
      },
      sessionManager: {
        getEntries: () => entries,
        getHeader: () => ({ id: "session-1", timestamp: "2026-06-15T12:00:00Z" }),
        getLeafId: () => leafId,
        getSessionName: () => "Token report",
        getSessionFile: () => sessionFile,
        getSessionDir: () => sessionDir,
      },
    },
  };
}

test("/tokens rejects arguments through its executable handler", async (t) => {
  const pi = createPiHarness();
  let opened = false;
  const handler = createTokensCommandHandler(pi, {
    openReport: async () => {
      opened = true;
    },
  });

  const { notifications, ctx } = createCommandContext({
    sessionDir: makeTempDir("token-report-args-", t),
    entries: [],
  });
  await handler("status now", ctx);

  assert.equal(opened, false);
  assert.deepEqual(notifications, [{ message: "Usage: /tokens", type: "error" }]);
});

test("/tokens writes a private local HTML report from sanitized analyzer output and opens it by default", async (t) => {
  const sessionDir = makeTempDir("token-report-report-", t);
  const entries = createSecretBearingSession();
  const pi = createPiHarness(toolCatalog);
  let openedPath;
  const handler = createTokensCommandHandler(pi, {
    openReport: async (path) => {
      openedPath = path;
    },
    now: () => new Date("2026-06-15T12:34:56Z"),
  });

  const { notifications, ctx } = createCommandContext({ sessionDir, entries, leafId: "a3" });
  await handler("", ctx);

  assert.ok(openedPath, "opens the generated report by default");
  const html = readFileSync(openedPath, "utf8");
  assert.match(html, /<h2>Overview<\/h2>/);
  assert.match(html, /<h2>Timeline<\/h2>/);
  assert.match(html, /<h2>Models<\/h2>/);
  assert.match(html, /<h2>Tools\/MCP<\/h2>/);
  assert.match(html, /<h2>Cache<\/h2>/);
  assert.match(html, /<h2>Caveats<\/h2>/);
  assert.match(html, /<tr><td>mcp<\/td><td>MCP proxy<\/td>/);
  assert.match(html, /<tr><td>subagent<\/td><td>Extension<\/td>/);
  assert.doesNotMatch(html, /MCP RAW RESULT/);
  assert.doesNotMatch(html, /run-42|subagent-chat-123|developer|session\.jsonl|metadata\.json/);
  assert.doesNotMatch(html, /SECRET USER PROMPT/);
  assert.doesNotMatch(html, /RAW TOOL OUTPUT/);
  assert.doesNotMatch(html, /RAW SUBAGENT TASK/);
  assert.doesNotMatch(html, /RAW SUBAGENT RESULT/);
  assert.doesNotMatch(html, /raw scratchpad/);
  assert.doesNotMatch(html, /secret query/);
  assert.doesNotMatch(html, /\/Users\/me/);
  assert.match(
    html,
    /This local report omits raw transcript text, raw tool arguments, and raw tool-result payloads by design\./,
  );
  assert.match(notifications.at(-1)?.message ?? "", /Requested opening local token report/);
  assert.equal(notifications.at(-1)?.type, "info");

  const reportStat = statSync(openedPath);
  const dirStat = statSync(dirname(openedPath));
  if (process.platform !== "win32") {
    assert.equal(reportStat.mode & 0o777, 0o600);
    assert.equal(dirStat.mode & 0o777, 0o700);
  }
});

test("/tokens explains cache_warm spend separately while keeping assistant counts turn-only", () => {
  const entries = [
    assistantEntry("a1", null, "2026-07-12T10:00:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usage({ input: 8000, output: 100, cacheRead: 2000, cost: 0.01 }),
    }),
    {
      type: "usage",
      id: "warm-1",
      parentId: "a1",
      timestamp: "2026-07-12T10:01:00.000Z",
      kind: "cache_warm",
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usage({ output: 1, cacheRead: 12000, cost: 0.001 }),
    },
    assistantEntry("a2", "warm-1", "2026-07-12T10:02:00.000Z", {
      provider: "anthropic",
      model: "claude-3-5-sonnet",
      usage: usage({ input: 12000, output: 80, cost: 0.036 }),
    }),
  ];
  const analysis = analyzeSessionEntries(entries);
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-12T10:03:00.000Z" });

  assert.match(
    html,
    /primary row is a total: it includes assistant-message usage plus Pi-native cache_warm, other usage entries \(by kind\), and compaction\/branch summary spend/,
  );
  assert.match(html, /Pi-native cache_warm \(non-turn\)/);
  assert.match(html, /<th>Assistant turns<\/th>/);
  assert.match(html, /<th>Assistant messages<\/th>/);
  assert.match(html, /includes \$0\.001 Pi-native cache_warm/);
  assert.match(html, /12,001 tokens.*1 non-turn request/);
  assert.match(
    html,
    /<tr><td>Primary assistant<\/td><td>—<\/td><td>20,000<\/td><td>181<\/td><td>14,000<\/td><td>0<\/td><td>34,181<\/td><td>\$0\.047<\/td><td>2<\/td><td>2<\/td><\/tr>/,
  );
  assert.match(
    html,
    /<tr><td>Pi-native cache_warm \(non-turn\)<\/td><td>—<\/td><td>0<\/td><td>1<\/td><td>12,000<\/td><td>0<\/td><td>12,001<\/td><td>\$0\.001<\/td><td>0<\/td><td>0<\/td><\/tr>/,
  );
});

test("/tokens primary breakdown rows reconcile with the primary total when summaries exist", () => {
  const assistant = assistantEntry("a1", null, "2026-07-12T10:00:00.000Z", {
    provider: "anthropic",
    model: "claude-3-5-sonnet",
    usage: usage({ input: 1000, output: 100, cost: 0.01 }),
  });
  const compaction = {
    type: "compaction",
    id: "c1",
    parentId: "a1",
    timestamp: "2026-07-12T10:01:00.000Z",
    summary: "s",
    usage: usage({ input: 500, output: 50, cost: 0.005 }),
  };
  const warm = {
    type: "usage",
    id: "warm-1",
    parentId: "c1",
    timestamp: "2026-07-12T10:02:00.000Z",
    kind: "cache_warm",
    provider: "anthropic",
    model: "claude-3-5-sonnet",
    usage: usage({ output: 1, cacheRead: 2000, cost: 0.001 }),
  };
  const rowTotals = (html, label) => {
    const m = new RegExp(
      `<tr><td>${label}</td><td>—</td>(?:<td>[^<]*</td>){4}<td>([\\d,]+)</td>`,
    ).exec(html);
    assert.ok(m, `row ${label} present`);
    return Number(m[1].replaceAll(",", ""));
  };
  for (const entries of [
    [assistant, compaction],
    [assistant, compaction, warm],
  ]) {
    const analysis = analyzeSessionEntries(entries);
    const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-12T10:03:00.000Z" });
    assert.match(html, /Compaction\/branch summaries \(non-turn\)/);
    assert.match(html, /compaction\/branch summary spend/);
    const parts =
      rowTotals(html, "Assistant-turn usage") +
      rowTotals(html, "Pi-native cache_warm \\(non-turn\\)") +
      rowTotals(html, "Compaction/branch summaries \\(non-turn\\)");
    assert.equal(parts, rowTotals(html, "Primary assistant"));
    assert.ok(rowTotals(html, "Compaction/branch summaries \\(non-turn\\)") > 0);
  }
});

test("buildTokensReportHtml escapes dynamic content while preserving required report structure", () => {
  const html = buildTokensReportHtml(
    {
      cacheMisses: { missedTokens: 0, missedCost: 0, missCount: 0, worst: [] },
      session: {
        sessionId: "session-<1>",
        sessionName: "<script>alert(1)</script>",
        startedAt: "2026-06-15T00:00:00Z",
        entryCount: 3,
        branchEntryCount: 3,
        scope: "active-branch",
        leafCount: 1,
        activeLeafId: "leaf",
        assistantTurnsOnActiveBranch: 1,
        assistantTurnsOffActiveBranch: 0,
      },
      totals: {
        primary: {
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 1,
          cacheWriteTokens: 0,
          totalTokens: 16,
          costUsd: 0.04,
          turns: 1,
          assistantMessages: 1,
        },
        toolResults: {
          inputTokens: 0,
          outputTokens: 0,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          totalTokens: 0,
          costUsd: 0,
          turns: 0,
          assistantMessages: 0,
        },
        combined: {
          inputTokens: 12,
          outputTokens: 6,
          cacheReadTokens: 1,
          cacheWriteTokens: 1,
          totalTokens: 20,
          costUsd: 0.05,
          turns: 2,
          assistantMessages: 2,
        },
      },
      primaryAssistant: {
        usage: {
          inputTokens: 10,
          outputTokens: 5,
          cacheReadTokens: 1,
          cacheWriteTokens: 0,
          totalTokens: 16,
          costUsd: 0.04,
          turns: 1,
          assistantMessages: 1,
        },
        usageCoverage: { assistantMessages: 1, withUsage: 1, withoutUsage: 0 },
        models: [
          {
            key: "openai/model<unsafe>",
            provider: "openai",
            modelId: "model<unsafe>",
            source: "primary",
            usage: {
              inputTokens: 10,
              outputTokens: 5,
              cacheReadTokens: 1,
              cacheWriteTokens: 0,
              totalTokens: 16,
              costUsd: 0.04,
              turns: 1,
              assistantMessages: 1,
            },
          },
        ],
        timeline: [
          {
            turnIndex: 1,
            entryId: "a1",
            timestamp: "2026-06-15T00:00:01Z",
            activeBranch: true,
            provider: "openai",
            modelId: "model<unsafe>",
            stopReason: "stop",
            usageReported: true,
            usage: {
              inputTokens: 10,
              outputTokens: 5,
              cacheReadTokens: 1,
              cacheWriteTokens: 0,
              totalTokens: 16,
              costUsd: 0.04,
              turns: 1,
              assistantMessages: 1,
            },
            toolCalls: { total: 1, mcp: 0, byTool: [{ toolName: "tool<script>", count: 1 }] },
            toolResults: { total: 1, errors: 0 },
          },
        ],
      },
      tools: {
        precision: "estimated",
        totalCalls: 1,
        totalResults: 1,
        totalErrors: 0,
        mcpCalls: 0,
        mcpProxyCalls: 0,
        mcpDirectCalls: 0,
        mcpApproxTokens: 0,
        totalToolApproxTokens: 100,
        byTool: [
          {
            toolName: "tool<script>",
            callCount: 1,
            resultCount: 1,
            errorCount: 0,
            approxTokens: 100,
            nestedUsage: {
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              totalTokens: 0,
              costUsd: 0,
              turns: 0,
              assistantMessages: 0,
            },
            nestedUsageResultCount: 0,
            mcp: false,
            source: {
              key: "source",
              label: "Extension <unsafe>",
              kind: "extension",
              estimated: true,
            },
          },
        ],
        bySource: [
          {
            source: {
              key: "source",
              label: "Extension <unsafe>",
              kind: "extension",
              estimated: true,
            },
            callCount: 1,
            approxTokens: 100,
            tools: ["tool<script>"],
          },
        ],
      },
      caveats: ["Estimated <b>only</b>"],
    },
    { generatedAt: "2026-06-15T00:00:02Z" },
  );

  assert.match(html, /<h2>Overview<\/h2>/);
  assert.match(html, /<h2>Timeline<\/h2>/);
  assert.match(html, /<h2>Models<\/h2>/);
  assert.match(html, /<h2>Tools\/MCP<\/h2>/);
  assert.match(html, /<h2>Cache<\/h2>/);
  assert.match(html, /<h2>Caveats<\/h2>/);
  assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.match(html, /tool&lt;script&gt;/);
  assert.match(html, /Extension &lt;unsafe&gt;/);
  assert.match(html, /Estimated &lt;b&gt;only&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<script>alert\(1\)<\/script>/);
});

function reportSection(html, title) {
  const section = html.split("<h2>" + title + "</h2>")[1]?.split("</section>")[0];
  assert.ok(section, "missing report section " + title);
  return section;
}

function metricCard(section, label) {
  const card = section.split('<p class="card-label">' + label + "</p>")[1]?.split("</article>")[0];
  assert.ok(card, "missing card " + label);
  return {
    value: card.match(/<p class="card-value">([^<]*)<\/p>/)?.[1],
    detail: card.match(/<p class="card-detail">([^<]*)<\/p>/)?.[1],
  };
}

function tableRows(section) {
  const table = section.match(/<table>(.*?)<\/table>/s)?.[1];
  assert.ok(table, "expected a report table");
  const headings = Array.from(table.matchAll(/<th>([^<]*)<\/th>/g), (match) => match[1]);
  return Array.from(table.matchAll(/<tr>(<td>.*?)<\/tr>/gs), ([, row]) =>
    Object.fromEntries(
      Array.from(row.matchAll(/<td>([^<]*)<\/td>/g), (match, i) => [headings[i], match[1]]),
    ),
  );
}

test("buildTokensReportHtml renders MCP est. tokens card and Est. tokens columns in Tools/MCP section", () => {
  const entries = [
    userEntry("u1", null, "2026-06-17T10:00:00Z", "user message"),
    assistantEntry("a1", "u1", "2026-06-17T10:00:05Z", {
      stopReason: "tool_use",
      content: [
        {
          type: "toolCall",
          id: "call-mcp-1",
          name: "mcp",
          arguments: { server: "search", query: "example" },
        },
        { type: "toolCall", id: "call-bash", name: "bash", arguments: { command: "ls" } },
      ],
      usage: usage({ input: 80, output: 10, cost: 0.18 }),
    }),
    toolResultEntry("tr1", "a1", "2026-06-17T10:00:06Z", "mcp", {}, false, "result content"),
    assistantEntry("a2", "tr1", "2026-06-17T10:00:10Z", {
      text: "Done.",
      usage: usage({ input: 40, output: 5, cost: 0.08 }),
    }),
  ];
  const analysis = analyzeSessionEntries(entries, { toolCatalog });
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-06-17T10:01:00Z" });

  const section = reportSection(html, "Tools/MCP");
  // MCP arguments and result account for 10 + 4 tokens. Bash adds 4 more.
  assert.deepEqual(metricCard(section, "MCP est. tokens"), {
    value: "14",
    detail: "18 all-tools est.",
  });
  const sources = tableRows(section.split("<h3>Tool sources</h3>")[1]);
  const tools = tableRows(section.split("<h3>Tools</h3>")[1]);
  assert.equal(sources.find((row) => row.Source === "MCP proxy")?.["Est. tokens"], "14");
  assert.equal(tools.find((row) => row.Tool === "mcp")?.["Est. tokens"], "14");

  // The tool estimates caveat should appear
  assert.match(html, /~4 chars\/token/);
  assert.match(html, /not provider-reported/);
});

function makeMinimalAnalysis(overrides = {}) {
  const zeroTotals = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    turns: 0,
    assistantMessages: 0,
  };
  return {
    cacheMisses: { missedTokens: 0, missedCost: 0, missCount: 0, worst: [] },
    session: {
      sessionId: "s1",
      sessionName: "Test",
      startedAt: "2026-07-12T00:00:00Z",
      entryCount: 1,
      branchEntryCount: 1,
      scope: "active-branch",
      leafCount: 1,
      activeLeafId: "a1",
      assistantTurnsOnActiveBranch: 1,
      assistantTurnsOffActiveBranch: 0,
    },
    totals: {
      primary: {
        ...zeroTotals,
        inputTokens: 10,
        outputTokens: 5,
        totalTokens: 15,
        costUsd: 0.02,
        turns: 1,
        assistantMessages: 1,
      },
      toolResults: { ...zeroTotals },
      combined: {
        ...zeroTotals,
        inputTokens: 30,
        outputTokens: 13,
        totalTokens: 43,
        costUsd: 0.07,
        turns: 3,
        assistantMessages: 3,
      },
    },
    primaryAssistant: {
      usage: { ...zeroTotals },
      usageCoverage: { assistantMessages: 1, withUsage: 1, withoutUsage: 0 },
      models: [],
      timeline: [],
    },
    tools: {
      precision: "estimated",
      totalCalls: 0,
      totalResults: 0,
      totalErrors: 0,
      mcpCalls: 0,
      mcpProxyCalls: 0,
      mcpDirectCalls: 0,
      mcpApproxTokens: 0,
      totalToolApproxTokens: 0,
      byTool: [],
      bySource: [],
    },
    caveats: [],
    ...overrides,
  };
}

test("renderUsageTotalsTable includes Provider column header and preserves Primary assistant and Combined rows", () => {
  const analysis = makeMinimalAnalysis();
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-12T00:00:00Z" });

  // Provider column header must be present
  assert.match(html, /<th>Provider<\/th>/);

  // Primary assistant row uses em-dash for provider
  assert.match(html, /<td>Primary assistant<\/td><td>\u2014<\/td>/);

  assert.doesNotMatch(html, /Subagents attributed|Discovery-only|Discovered subagent/);

  // Combined row uses em-dash for provider
  assert.match(html, /<td>Combined \(native records\)<\/td><td>\u2014<\/td>/);
});

test("buildTokensReportHtml section order is: Overview, Tools/MCP, Cache misses, Timeline, Models, Cache, Caveats", () => {
  const analysis = makeMinimalAnalysis();
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-12T00:00:00Z" });

  const overviewIdx = html.indexOf("<h2>Overview</h2>");
  const toolsMcpIdx = html.indexOf("<h2>Tools/MCP</h2>");
  const cacheMissesIdx = html.indexOf("<h2>Cache misses</h2>");
  const timelineIdx = html.indexOf("<h2>Timeline</h2>");
  const agentsIdx = html.indexOf("<h2>Models</h2>");
  const cacheIdx = html.indexOf("<h2>Cache</h2>");
  const caveatsIdx = html.indexOf("<h2>Caveats</h2>");

  assert.ok(overviewIdx !== -1, "Overview section present");
  assert.ok(toolsMcpIdx !== -1, "Tools/MCP section present");
  assert.ok(cacheMissesIdx !== -1, "Cache misses section present");
  assert.ok(timelineIdx !== -1, "Timeline section present");
  assert.ok(agentsIdx !== -1, "Models section present");
  assert.ok(cacheIdx !== -1, "Cache section present");
  assert.ok(caveatsIdx !== -1, "Caveats section present");

  assert.ok(overviewIdx < toolsMcpIdx, "Overview before Tools/MCP");
  assert.ok(toolsMcpIdx < cacheMissesIdx, "Tools/MCP before Cache misses");
  assert.ok(cacheMissesIdx < timelineIdx, "Cache misses before Timeline");
  assert.ok(timelineIdx < agentsIdx, "Timeline before Models");
  assert.ok(agentsIdx < cacheIdx, "Models before Cache");
  assert.ok(cacheIdx < caveatsIdx, "Cache before Caveats");
});

// ---------------------------------------------------------------------------
// Cache misses section
// ---------------------------------------------------------------------------

test("buildTokensReportHtml renders Cache misses section with cards and worst table when missCount > 0", () => {
  const analysis = makeMinimalAnalysis({
    cacheMisses: {
      missedTokens: 12_500,
      missedCost: 0.0375,
      missCount: 3,
      worst: [
        {
          turnIndex: 4,
          idleMs: 420_000,
          modelChanged: false,
          missedTokens: 8000,
          missedCost: 0.024,
        },
        { turnIndex: 9, idleMs: 25_000, modelChanged: true, missedTokens: 3000, missedCost: 0.009 },
        {
          turnIndex: 1,
          idleMs: 45_000,
          modelChanged: false,
          missedTokens: 1500,
          missedCost: 0.0045,
        },
      ],
    },
  });
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-12T00:00:00Z" });

  const section = reportSection(html, "Cache misses");
  assert.match(section, /A cache miss is prompt content/);
  assert.match(section, /comparison baseline is the most recent provider request/);
  assert.match(section, /may be an assistant turn or a Pi-native cache_warm refresh/);
  assert.match(section, /Only misses above a small noise floor are counted\./);

  assert.equal(metricCard(section, "Missed tokens").value, "12,500");
  assert.equal(metricCard(section, "Extra cost").value, "$0.0375");
  assert.equal(metricCard(section, "Miss count").value, "3");
  assert.deepEqual(tableRows(section), [
    {
      Turn: "5",
      "Idle gap": "7 min",
      "Model changed": "no",
      "Missed tokens": "8,000",
      "Extra cost": "$0.024",
    },
    {
      Turn: "10",
      "Idle gap": "25s",
      "Model changed": "yes",
      "Missed tokens": "3,000",
      "Extra cost": "$0.009",
    },
    {
      Turn: "2",
      "Idle gap": "45s",
      "Model changed": "no",
      "Missed tokens": "1,500",
      "Extra cost": "$0.0045",
    },
  ]);

  // Section is positioned after Tools/MCP and before Timeline
  const toolsMcpIdx = html.indexOf("<h2>Tools/MCP</h2>");
  const cacheMissesIdx = html.indexOf("<h2>Cache misses</h2>");
  const timelineIdx = html.indexOf("<h2>Timeline</h2>");
  assert.ok(toolsMcpIdx < cacheMissesIdx, "Cache misses after Tools/MCP");
  assert.ok(cacheMissesIdx < timelineIdx, "Cache misses before Timeline");
});

for (const [previous, current, idleMs, rendered] of [
  ["invalid", "2026-07-01T11:01:00Z", undefined, "—"],
  ["2026-07-01T11:00:00Z", "invalid", undefined, "—"],
  ["1970-01-01T00:00:00Z", "1970-01-01T00:00:01Z", 1000, "1s"],
  ["2026-07-01T11:00:00Z", "2026-07-01T11:00:00Z", 0, "0s"],
]) {
  test(`cache miss idle gap from ${previous} to ${current} renders as ${rendered}`, () => {
    const analysis = analyzeSessionEntries([
      assistantEntry("a1", null, previous, {
        usage: usage({ input: 6000, cacheRead: 2000, output: 100, cost: 0.01 }),
      }),
      assistantEntry("a2", "a1", current, {
        usage: usage({ input: 8000, output: 100, cost: 0.016 }),
      }),
    ]);
    assert.equal(analysis.cacheMisses.missedTokens, 8000);
    assert.equal(analysis.cacheMisses.missedCost, 0.008);

    const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-12T00:00:00Z" });
    const gap = html.match(/<tr><td>2<\/td><td>([^<]*)<\/td><td>no<\/td>/)?.[1];
    assert.equal(gap, rendered);
    assert.equal(analysis.cacheMisses.worst[0].idleMs, idleMs);
  });
}

test("buildTokensReportHtml renders Cache misses empty state when missCount is 0", () => {
  // makeMinimalAnalysis already defaults cacheMisses to missCount=0
  const analysis = makeMinimalAnalysis();
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-12T00:00:00Z" });

  // Section heading present
  assert.match(html, /<h2>Cache misses<\/h2>/);

  // Explanatory note present
  assert.match(html, /A cache miss is prompt content/);

  // Empty-state note present
  assert.match(html, /No significant cache misses detected\./);

  // No worst-misses table columns (table is omitted in empty state)
  assert.doesNotMatch(html, /<th>Idle gap<\/th>/);
  assert.doesNotMatch(html, /<th>Model changed<\/th>/);
});

// ---------------------------------------------------------------------------
// observedLatency HTML rendering (ts-j1k4)
// ---------------------------------------------------------------------------

test("buildTokensReportHtml renders Med. obs. wall-clock latency column and section-note in the tools table when pairs exist", () => {
  // Entries with matching toolCallIds so that pairToolCalls can build pairs.
  // bash: +2s (2000ms). read: +7200s (7200000ms = 2h, simulating a paused run).
  const entries = [
    userEntry("u1", null, "2026-07-11T08:00:00.000Z", "user prompt"),
    {
      type: "message",
      id: "a1",
      parentId: "u1",
      timestamp: "2026-07-11T08:00:00.000Z",
      message: {
        role: "assistant",
        provider: "openai",
        model: "gpt-5",
        stopReason: "tool_use",
        content: [
          { type: "toolCall", toolCallId: "tc-bash-x", name: "bash", arguments: { command: "ls" } },
          {
            type: "toolCall",
            toolCallId: "tc-read-x",
            name: "read",
            arguments: { path: "/tmp/file" },
          },
        ],
        usage: usage({ input: 100, output: 10, cost: 0.2 }),
      },
    },
    {
      type: "message",
      id: "tr1",
      parentId: "a1",
      timestamp: "2026-07-11T08:00:02.000Z",
      message: {
        role: "toolResult",
        toolName: "bash",
        toolCallId: "tc-bash-x",
        isError: false,
        content: [{ type: "text", text: "ok" }],
      },
    },
    {
      type: "message",
      id: "tr2",
      parentId: "tr1",
      timestamp: "2026-07-11T10:00:00.000Z",
      message: {
        role: "toolResult",
        toolName: "read",
        toolCallId: "tc-read-x",
        isError: false,
        content: [{ type: "text", text: "content" }],
      },
    },
    assistantEntry("a2", "tr2", "2026-07-11T10:00:05.000Z", {
      text: "Done.",
      usage: usage({ input: 50, output: 5, cost: 0.1 }),
    }),
  ];

  const analysis = analyzeSessionEntries(entries, { activeLeafId: "a2" });
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-07-11T10:00:10.000Z" });

  // Column header must be present in the tools table.
  assert.match(html, /Med\. obs\. wall-clock latency/, "column header present");

  // Section note must explain the wall-clock / paused-run semantics.
  assert.match(html, /Obs\. wall-clock latency is the elapsed time/, "section-note text present");
  assert.match(html, /supervisor pauses/, "section-note mentions supervisor pauses");
  assert.match(html, /paused awaiting input/, "section-note mentions paused runs");

  // bash: 2000ms → formatted as 2s
  assert.match(html, /2s/, "bash 2s latency rendered");

  // read: 7200000ms = 2h → formatted as 2h
  assert.match(html, /2h/, "read 2h latency rendered (large value indicating paused run)");

  // Token and cost values must still be correct and untouched (combined total 165 tokens, $0.30 cost).
  assert.match(html, /\$0\.30/, "combined cost untouched in report");
  assert.match(html, /<td>165<\/td>/, "combined total tokens untouched in report");
});

test("report renders other usage kinds and tool-result usage without leaking raw payloads", async (t) => {
  const sessionDir = makeTempDir("token-report-kinds-", t);
  const toolResult = toolResultEntry(
    "r1",
    "a1",
    "2026-05-01T10:00:01Z",
    "bash",
    undefined,
    false,
    "RAW TOOL RESULT PAYLOAD",
  );
  const entries = [
    userEntry("u0", null, "2026-05-01T09:59:00Z", "SECRET PROMPT TEXT"),
    assistantEntry("a1", "u0", "2026-05-01T10:00:00Z", {
      content: [
        { type: "toolCall", id: "t1", name: "bash", arguments: { command: "RAW TOOL ARGUMENT" } },
      ],
      usage: usage({ input: 10, output: 5, cost: 0.1 }),
    }),
    {
      ...toolResult,
      message: {
        ...toolResult.message,
        usage: {
          input: 700,
          output: 300,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 1000,
          cost: { total: 0.5 },
        },
      },
    },
    {
      type: "usage",
      id: "k1",
      parentId: "r1",
      timestamp: "2026-05-01T10:03:00Z",
      kind: "subagent",
      note: "review-helper",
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
    },
  ];
  let openedPath;
  const handler = createTokensCommandHandler(createPiHarness(toolCatalog), {
    openReport: async (path) => {
      openedPath = path;
    },
  });
  const { ctx } = createCommandContext({ sessionDir, entries });
  await handler("", ctx);

  const html = readFileSync(openedPath, "utf8");
  assert.match(html, /subagent: review-helper \(1 entry\)<\/td><td>anthropic\/claude-x<\/td>/);
  assert.match(html, /Other usage entries<\/dt><dd>40 tokens/);
  assert.match(html, /<td>Tool-result usage<\/td><td>—<\/td><td>700<\/td><td>300<\/td>/);
  assert.match(html, /<th>Nested usage tokens<\/th>/);
  assert.match(html, /<td>bash<\/td>.*<td>1,000<\/td><td>\$0\.50<\/td>/);
  assert.doesNotMatch(html, /RAW TOOL (RESULT PAYLOAD|ARGUMENT)|SECRET PROMPT TEXT/);
});

test("/tokens without UI writes to stderr only, never stdout, and does not open the report", async (t) => {
  const sessionDir = makeTempDir("token-report-noui-", t);
  let opened = false;
  const handler = createTokensCommandHandler(createPiHarness(), {
    openReport: async () => {
      opened = true;
    },
  });
  const { ctx } = createCommandContext({ sessionDir, entries: [] });
  ctx.hasUI = false;
  ctx.mode = "print";
  const out = [];
  const err = [];
  const originalLog = console.log;
  const originalError = console.error;
  const originalWrite = process.stdout.write;
  console.log = (message) => out.push(message);
  console.error = (message) => err.push(message);
  process.stdout.write = (chunk) => {
    out.push(String(chunk));
    return true;
  };
  try {
    await handler("", ctx);
    await handler("bogus", ctx);
  } finally {
    console.log = originalLog;
    console.error = originalError;
    process.stdout.write = originalWrite;
  }
  assert.equal(opened, false);
  assert.deepEqual(out, []);
  assert.match(err[0] ?? "", /Generated local token report at .*tokens-report\.html/);
  assert.equal(err[1], "Usage: /tokens");
});

test("/tokens in RPC mode notifies through the UI but does not open a browser", async (t) => {
  const sessionDir = makeTempDir("token-report-rpc-", t);
  let opened = false;
  const handler = createTokensCommandHandler(createPiHarness(), {
    openReport: async () => {
      opened = true;
    },
  });
  const { ctx, notifications } = createCommandContext({ sessionDir, entries: [] });
  ctx.mode = "rpc";
  await handler("", ctx);
  assert.equal(opened, false);
  assert.match(notifications[0]?.message ?? "", /Generated local token report at /);
});

test("/tokens reports the path when opening fails", async (t) => {
  const sessionDir = makeTempDir("token-report-openfail-", t);
  const handler = createTokensCommandHandler(createPiHarness(), {
    openReport: async () => {
      throw new Error("no browser");
    },
  });
  const { notifications, ctx } = createCommandContext({ sessionDir, entries: [] });
  await handler("", ctx);
  assert.equal(notifications.at(-1)?.type, "warning");
  assert.match(notifications.at(-1)?.message ?? "", /tokens-report\.html.*no browser/);
});

test("report HTML never contains nested tool-call argument values", () => {
  const result = toolResultEntry("tr1", "a1", "2026-06-16T00:00:01Z", "codemode", {
    nestedCalls: { calls: [{ arguments: { intercomTarget: "NESTED-ARG-SENTINEL" } }] },
  });
  result.message.nestedCalls = {
    calls: [{ name: "subagent", arguments: { intercomTarget: "NESTED-ARG-SENTINEL" } }],
  };
  const analysis = analyzeSessionEntries(
    [
      assistantEntry("a1", null, "2026-06-16T00:00:00Z", {
        usage: usage({ input: 1, output: 1, cost: 0 }),
      }),
      result,
    ],
    { activeLeafId: "tr1", toolCatalog },
  );
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-06-16T00:00:02Z" });
  assert.doesNotMatch(html, /NESTED-ARG-SENTINEL/);
});

test("report HTML renders no strings from custom data, custom_message details, or tool-result details/arguments", () => {
  const S = (name) => `SENTINEL-${name}`;
  const nested = {
    agent: S("AGENT"),
    sessionFile: `/home/${S("PATH")}/run-1/session.jsonl`,
    intercomTarget: S("INTERCOM"),
    model: S("MODEL"),
    usage: { input: 5, output: 5, totalTokens: 10, cost: { total: 1 } },
    results: [{ agent: S("RESULT-AGENT"), usage: { input: 1, output: 1 } }],
  };
  const codemodeStore = {
    store: { [S("STORE-KEY")]: { value: S("STORE-VALUE"), agent: S("STORE-AGENT") } },
    nestedCalls: { calls: [{ name: "subagent", arguments: { task: S("NESTED-ARG") } }] },
  };
  const result = toolResultEntry(
    "tr1",
    "a1",
    "2026-06-16T00:00:01Z",
    "codemode",
    codemodeStore,
    false,
    S("RESULT-CONTENT"),
  );
  result.message.usage = { input: 40, output: 10, cost: { total: 0.1 } };
  const unknownTool = toolResultEntry("tr2", "tr1", "2026-06-16T00:00:02Z", "mystery", nested);
  const entries = [
    assistantEntry("a1", null, "2026-06-16T00:00:00Z", {
      content: [
        { type: "toolCall", id: "c1", name: "codemode", arguments: { code: S("CALL-ARG") } },
      ],
      usage: usage({ input: 1, output: 1, cost: 0 }),
    }),
    result,
    unknownTool,
    {
      type: "custom",
      id: "cu1",
      parentId: "tr2",
      timestamp: "2026-06-16T00:00:03Z",
      customType: S("CUSTOM-TYPE"),
      data: nested,
    },
    {
      type: "custom_message",
      id: "cm1",
      parentId: "cu1",
      timestamp: "2026-06-16T00:00:04Z",
      customType: S("CM-TYPE"),
      content: S("CM-CONTENT"),
      display: true,
      details: nested,
    },
  ];
  const analysis = analyzeSessionEntries(entries, { activeLeafId: "cm1", toolCatalog });
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-06-16T00:00:05Z" });
  assert.doesNotMatch(html, /SENTINEL/);
  assert.doesNotMatch(html, /session\.jsonl|run-1/);
  // Nested spend is still shown per tool from native ToolResultMessage.usage only.
  assert.match(html, /<td>codemode<\/td>.*<td>50<\/td>/);
});

test("report scope label reflects null and unknown leaves and shows zero spend", () => {
  const entries = [
    assistantEntry("a1", null, "2026-06-16T00:00:00Z", {
      usage: usage({ input: 100, output: 20, cost: 0.5 }),
    }),
  ];
  function assertCombinedTotal(html, tokens, cost) {
    const card = metricCard(reportSection(html, "Overview"), "Combined total");
    assert.equal(card.value, tokens);
    assert.equal(card.detail.split(" • ")[0], cost);
  }

  const root = buildTokensReportHtml(analyzeSessionEntries(entries, { activeLeafId: null }));
  assertCombinedTotal(root, "0", "$0.00");
  assert.match(root, /Empty branch: the session is positioned at the root/);
  assert.doesNotMatch(root, /Active branch only/);
  const unknown = buildTokensReportHtml(analyzeSessionEntries(entries, { activeLeafId: "nope" }));
  assertCombinedTotal(unknown, "0", "$0.00");
  assert.match(unknown, /Active branch could not be determined/);
  assert.doesNotMatch(unknown, /Active branch only/);
  const ok = buildTokensReportHtml(analyzeSessionEntries(entries, { activeLeafId: "a1" }));
  assertCombinedTotal(ok, "120", "$0.50");
  assert.match(ok, /Active branch only/);
});

test("win32 open command is shell-free rundll32 even for paths with & and %", () => {
  const { buildOpenReportCommands } = __testing;
  const path = "C:\\Work\\R&D %PATH%\\tokens-report.html";
  const commands = buildOpenReportCommands(path, "win32", { SystemRoot: "D:\\Win" });
  assert.deepEqual(commands, [
    {
      command: "D:\\Win\\System32\\rundll32.exe",
      args: ["url.dll,FileProtocolHandler", path],
      cwd: "D:\\Win\\System32",
    },
  ]);
  assert.equal(
    buildOpenReportCommands(path, "win32", {})[0].command,
    "C:\\Windows\\System32\\rundll32.exe",
  );
  assert.deepEqual(buildOpenReportCommands("/tmp/r.html", "darwin"), [
    { command: "open", args: ["/tmp/r.html"] },
  ]);
  assert.deepEqual(
    buildOpenReportCommands("/tmp/r.html", "linux").map((c) => c.command),
    ["xdg-open", "gio"],
  );
});

test("/tokens opens the report via the injected opener in TUI mode", async (t) => {
  const sessionDir = makeTempDir("token-report-open-", t);
  let opened = false;
  const handler = createTokensCommandHandler(createPiHarness(), {
    openReport: async () => {
      opened = true;
    },
  });
  const { ctx } = createCommandContext({ sessionDir, entries: [] });
  await handler("", ctx);
  assert.equal(opened, true);
});

test("tool source labels never include raw source specifiers or local paths", () => {
  const sentinel = "/Users/sentinel-secret/private-ext/index.ts";
  const entries = [
    assistantEntry("a1", null, "2026-06-17T10:00:00Z", {
      text: "x",
      content: [{ type: "toolCall", id: "c1", name: "custom_tool", arguments: {} }],
      usage: usage({ input: 10, output: 1, cost: 0.01 }),
    }),
  ];
  const toolCatalog = [
    {
      name: "custom_tool",
      sourceInfo: { source: sentinel, path: sentinel, scope: "project", origin: "top-level" },
    },
  ];
  const analysis = analyzeSessionEntries(entries, { toolCatalog });
  const html = buildTokensReportHtml(analysis, { generatedAt: "2026-06-17T10:01:00Z" });
  assert.equal(html.includes("sentinel-secret"), false);
  assert.equal(JSON.stringify(analysis).includes("sentinel-secret"), false);
  assert.equal(analysis.tools.byTool[0]?.source.kind, "extension");
});

test("/tokens on win32 TUI runs absolute System32 rundll32 for a path with & and %", async (t) => {
  const sessionDir = makeTempDir("tokens-R&D-%PATH%-", t);
  const entries = createSecretBearingSession();
  const calls = [];
  const handler = createTokensCommandHandler(createPiHarness(), {
    platform: "win32",
    env: { SystemRoot: "D:\\Win" },
    exec: async (command, args, options) => {
      calls.push({ command, args, cwd: options.cwd });
    },
  });
  const { ctx, notifications } = createCommandContext({ sessionDir, entries });
  await handler("", ctx);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].command, "D:\\Win\\System32\\rundll32.exe");
  assert.equal(calls[0].cwd, "D:\\Win\\System32");
  assert.equal(calls[0].args[0], "url.dll,FileProtocolHandler");
  assert.equal(calls[0].args.length, 2);
  assert.ok(calls[0].args[1].startsWith(sessionDir));
  assert.match(calls[0].args[1], /R&D-%PATH%-/);
  assert.match(notifications.at(-1).message, /^Requested opening/);
});

test("openLocalReport win32 passes & and % path verbatim to rundll32", async () => {
  const { openLocalReport } = await import("../extensions/token-report/report.ts");
  const target = "C:\\Work\\R&D %PATH%\\tokens-report.html";
  const calls = [];
  await openLocalReport(target, {
    platform: "win32",
    env: { SystemRoot: "C:\\Windows" },
    exec: async (command, args, options) => {
      calls.push({ command, args, cwd: options.cwd });
    },
  });
  assert.deepEqual(calls, [
    {
      command: "C:\\Windows\\System32\\rundll32.exe",
      args: ["url.dll,FileProtocolHandler", target],
      cwd: "C:\\Windows\\System32",
    },
  ]);
});

test("coverage and timeline labels follow the analyzed entries across sibling branches", () => {
  const ts = "2026-06-16T00:00:00Z";
  const entries = [
    userEntry("root", null, ts, "question"),
    assistantEntry("a", "root", ts, { usage: { input: 15 } }),
    assistantEntry("b", "root", ts),
  ];
  const branch = analyzeSessionEntries(entries, { activeLeafId: "a" });
  const html = buildTokensReportHtml(branch);
  assert.match(html, /All analyzed assistant turns had provider usage/);
  assert.doesNotMatch(html, /All assistant turns on this session/);
  assert.match(html, /1 elsewhere in session/);
  assert.equal(branch.primaryAssistant.timeline[0].activeBranch, true);

  const whole = analyzeSessionEntries(entries);
  const all = buildTokensReportHtml(whole);
  assert.equal(whole.primaryAssistant.timeline.length, 2);
  assert.ok(whole.primaryAssistant.timeline.every((t) => t.activeBranch === undefined));
  assert.match(all, /1 assistant turn was missing/);
  assert.match(all, /2 across the whole session/);
  assert.doesNotMatch(
    all,
    /active branch|off-branch|on analyzed branch|sibling branches are excluded|<td>active<\/td>/i,
  );
  const root = buildTokensReportHtml(analyzeSessionEntries(entries, { activeLeafId: null }));
  assert.match(root, /No assistant turns were analyzed/);
});
