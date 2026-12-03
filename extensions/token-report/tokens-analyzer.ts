import type { ExtensionContext, SessionEntry, ToolInfo } from "@earendil-works/pi-coding-agent";
import { computeMedian, pairToolCalls } from "./tool-pairing.ts";
import { getMcpToolKind } from "./mcp-tools.ts";

// Cache-miss detection ported from pi-coding-agent@0.80.6 core/cache-stats.
const NOISE_FLOOR_TOKENS = 1024;
// The upstream provider prompt-cache TTL is ~5 minutes; large idle gaps between turns tend
// to cause cache misses because entries expire. Detection reports idleMs but does not gate on the TTL.

const BUILT_IN_TOOL_NAMES = new Set(["bash", "read", "edit", "write", "grep", "find", "ls"]);
/** Approximate characters per token used for tool-payload size estimates. */
const CHARS_PER_TOKEN = 4;
type TokensAnalysisSessionManager = Pick<
  ExtensionContext["sessionManager"],
  "getEntries" | "getHeader" | "getLeafId" | "getSessionName"
>;

export type UsageTotals = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  totalTokens: number;
  costUsd: number;
  turns: number;
  assistantMessages: number;
};

export type UsageCoverage = {
  assistantMessages: number;
  withUsage: number;
  withoutUsage: number;
};

export type ModelUsage = {
  key: string;
  provider?: string;
  modelId: string;
  source: "primary";
  usage: UsageTotals;
};

type ToolSourceEstimate = {
  key: string;
  label: string;
  kind: "built-in" | "extension" | "mcp-proxy" | "mcp-direct" | "unknown";
  estimated: true;
};

/**
 * Per-tool observed wall-clock latency statistics derived from paired tool calls and results.
 *
 * "Observed wall-clock latency" is the elapsed time between the assistant message that
 * contained the tool call and the tool-result message, as recorded in the session log.
 * It is NOT tool execution time: it includes idle time, supervisor pauses, human hold time,
 * and any queueing between events. Values exceeding minutes or hours usually indicate the
 * run was paused awaiting a decision, not that the tool itself was slow.
 */
export type ToolLatency = {
  /** Median observed wall-clock latency in milliseconds across all paired call/result events. */
  medianMs: number;
  /** Maximum observed wall-clock latency in milliseconds. */
  maxMs: number;
  /** Number of call/result pairs used to compute these statistics. */
  pairedCount: number;
};

export type ToolUsage = {
  toolName: string;
  callCount: number;
  resultCount: number;
  errorCount: number;
  /** Estimated tokens consumed by this tool's call arguments plus result content. */
  approxTokens: number;
  /**
   * Provider-reported usage Pi attached to this tool's results (`ToolResultMessage.usage`),
   * e.g. LLM calls the tool made internally.
   */
  nestedUsage: UsageTotals;
  /** Number of tool results whose `usage` was counted into `nestedUsage`. */
  nestedUsageResultCount: number;
  mcp: boolean;
  source: ToolSourceEstimate;
  /**
   * Observed wall-clock latency statistics for this tool, derived from paired call/result
   * events. Absent when no matched pairs exist (e.g. the session is still active or all
   * call IDs were unmatched). See {@link ToolLatency} for the interpretation caveat.
   */
  observedLatency?: ToolLatency;
};

export type ToolSourceUsage = {
  source: ToolSourceEstimate;
  callCount: number;
  /** Estimated tokens consumed by all tools in this source group. */
  approxTokens: number;
  tools: string[];
};

/** Non-assistant, non-cache_warm `usage` entries grouped by kind/note and provider/model. */
export type UsageKindBucket = {
  key: string;
  kind: string;
  note?: string;
  /** Human label: `kind`, or `kind: note` when the entry carries a note. */
  label: string;
  provider?: string;
  modelId?: string;
  entryCount: number;
  usage: UsageTotals;
};

export type UsageTimelineTurn = {
  turnIndex: number;
  entryId: string;
  timestamp: string;
  activeBranch: boolean;
  provider?: string;
  modelId?: string;
  stopReason?: string;
  usageReported: boolean;
  usage: UsageTotals;
  toolCalls: {
    total: number;
    mcp: number;
    byTool: Array<{
      toolName: string;
      count: number;
    }>;
  };
  toolResults: {
    total: number;
    errors: number;
  };
};

type ToolCatalogEntry = Pick<ToolInfo, "name" | "sourceInfo">;

/**
 * Structural interface for a model price source.
 * ctx.modelRegistry from ExtensionContext satisfies this shape.
 * When absent, the cache-read rate fallback is 0.
 */
type ModelPriceSource = {
  find(provider: string, modelId: string): { cost: { cacheRead: number } } | undefined;
};

export type CacheMissEvent = {
  /**
   * 0-based index of the assistant message across all primary assistant messages
   * processed in session order (incremented for every assistant message, including
   * those with no miss). Stable across analysis runs on the same entries.
   */
  turnIndex: number;
  /**
   * Milliseconds elapsed since the comparison baseline's provider-request timestamp.
   * The baseline may be a previous assistant message or a Pi-native cache_warm refresh.
   */
  idleMs: number;
  /**
   * True when the provider/model key changed relative to the comparison baseline's
   * most recent provider request, which may be an assistant message or cache_warm refresh.
   */
  modelChanged: boolean;
  missedTokens: number;
  missedCost: number;
};

type CacheMisses = {
  /** Total tokens that could have been served from cache but were not. */
  missedTokens: number;
  /** Estimated USD cost of the cache misses. */
  missedCost: number;
  /** Number of individual miss events above the noise floor. */
  missCount: number;
  /** Top-10 individual miss events, sorted by missedTokens descending. */
  worst: CacheMissEvent[];
};

type CacheMissPrev = {
  promptTokens: number;
  timestamp: number;
  modelKey: string;
  /**
   * True when the most-recent provider-request baseline (assistant message or Pi-native
   * cache_warm refresh) has established cache support; carried forward for later comparisons.
   */
  reportedCache: boolean;
};

type CacheMissMessage = {
  usage?: unknown;
  provider?: unknown;
  model?: unknown;
};

type CacheMissAnalysisState = {
  previous?: CacheMissPrev;
  assistantTurnIndex: number;
  events: CacheMissEvent[];
  totalMissedTokens: number;
  totalMissedCost: number;
};

type CacheMissAnalyzer = {
  reset(): void;
  record(message: CacheMissMessage, timestamp: string): void;
  recordCacheWarm(message: CacheMissMessage, timestamp: string): void;
  summarize(): CacheMisses;
};

type SessionUsageAnalysisOptions = {
  sessionId?: string;
  sessionName?: string;
  startedAt?: string;
  activeLeafId?: string | null;
  toolCatalog?: readonly ToolCatalogEntry[];
  /** Optional pricing source used to look up the cache-read token rate when a message has no cacheRead tokens. */
  priceSource?: ModelPriceSource;
};

export type SessionUsageAnalysis = {
  cacheMisses: CacheMisses;
  session: {
    sessionId?: string;
    sessionName?: string;
    startedAt?: string;
    /** Whole-session entry count (all branches); spend totals cover the active branch only. */
    entryCount: number;
    /** Entries on the analyzed active branch. */
    branchEntryCount: number;
    leafCount: number;
    activeLeafId?: string | null;
    /**
     * Which entries were analyzed: the active branch, nothing because the leaf is null (root),
     * nothing because the leaf id was not found (fail closed), or every entry when no leaf was given.
     */
    scope: "active-branch" | "empty-root" | "unknown-leaf" | "whole-session";
    assistantTurnsOnActiveBranch: number;
    assistantTurnsOffActiveBranch: number;
  };
  totals: {
    primary: UsageTotals;
    /** Provider-reported `ToolResultMessage.usage`, attributed per tool in `tools.byTool`. */
    toolResults: UsageTotals;
    /** primary + toolResults (native records only); matches Pi's session totals where data is present. */
    combined: UsageTotals;
  };
  primaryAssistant: {
    /**
     * All provider-reported primary usage: assistant turns, every `usage` entry
     * (cache_warm and other kinds) and compaction/branch_summary spend.
     */
    usage: UsageTotals;
    /** Usage attributed to assistant messages only; cache_warm and summary entries are excluded. */
    assistantTurnUsage: UsageTotals;
    /** Usage attributed to Pi-native cache_warm entries only. */
    cacheWarmUsage: UsageTotals;
    /** Usage attributed to non-cache_warm `usage` entries only (e.g. kind `subagent`). */
    otherUsage: UsageTotals;
    /** `otherUsage` split by kind/note and provider/model. */
    otherUsageByKind: UsageKindBucket[];
    /** Usage attributed to compaction/branch_summary entries only (non-turn, no model). */
    summaryUsage: UsageTotals;
    /** Number of Pi-native cache_warm entries with usable usage data. */
    cacheWarmRequestCount: number;
    usageCoverage: UsageCoverage;
    models: ModelUsage[];
    timeline: UsageTimelineTurn[];
  };
  tools: {
    precision: "estimated";
    totalCalls: number;
    totalResults: number;
    totalErrors: number;
    mcpCalls: number;
    mcpProxyCalls: number;
    mcpDirectCalls: number;
    /** Estimated tokens across all MCP tool calls and results combined. */
    mcpApproxTokens: number;
    /** Estimated tokens across all tool calls and results combined. */
    totalToolApproxTokens: number;
    byTool: ToolUsage[];
    bySource: ToolSourceUsage[];
  };
  caveats: string[];
};

type MutableTurn = UsageTimelineTurn & {
  toolCallCounts: Map<string, number>;
};

export function analyzeCurrentSessionUsage(
  sessionManager: TokensAnalysisSessionManager,
  toolCatalog: readonly ToolCatalogEntry[] = [],
  priceSource?: ModelPriceSource,
): SessionUsageAnalysis {
  const header = sessionManager.getHeader();
  return analyzeSessionEntries(sessionManager.getEntries(), {
    sessionId: header?.id,
    sessionName: sessionManager.getSessionName(),
    startedAt: header?.timestamp,
    activeLeafId: sessionManager.getLeafId(),
    toolCatalog,
    priceSource,
  });
}

export function analyzeSessionEntries(
  allEntries: SessionEntry[],
  {
    sessionId,
    sessionName,
    startedAt,
    activeLeafId,
    toolCatalog = [],
    priceSource,
  }: SessionUsageAnalysisOptions = {},
): SessionUsageAnalysis {
  const byId = new Map<string, SessionEntry>();
  const childCounts = new Map<string, number>();
  for (const entry of allEntries) {
    byId.set(entry.id, entry);
    if (entry.parentId) {
      childCounts.set(entry.parentId, (childCounts.get(entry.parentId) ?? 0) + 1);
    }
  }

  const leafCount = allEntries.filter((entry) => !childCounts.has(entry.id)).length;
  const activeBranchIds = collectActiveBranchIds(activeLeafId, byId);
  // Spend and cache-miss baselines are scoped to the active branch only; sibling branches are
  // counted in session metadata but never contribute. An explicit null leaf (navigated to the
  // root) is an empty branch; an unknown leaf id fails closed (nothing analyzed) rather than
  // silently analyzing every entry. Only a leaf that was not supplied at all (direct callers)
  // analyzes the whole entry list as one linear branch.
  const scope: SessionUsageAnalysis["session"]["scope"] =
    activeLeafId === undefined
      ? "whole-session"
      : activeLeafId === null
        ? "empty-root"
        : byId.has(activeLeafId)
          ? "active-branch"
          : "unknown-leaf";
  const entries =
    scope === "whole-session"
      ? allEntries
      : allEntries.filter((entry) => activeBranchIds.has(entry.id));
  const wholeSessionAssistantTurns = allEntries.filter(
    (entry) => entry.type === "message" && entry.message.role === "assistant",
  ).length;
  const toolCatalogByName = new Map(toolCatalog.map((tool) => [tool.name, tool]));
  const primaryTotals = createUsageTotals();
  const primaryAssistantUsage = createUsageTotals();
  const primaryCacheWarmUsage = createUsageTotals();
  const primarySummaryUsage = createUsageTotals();
  const primaryOtherUsage = createUsageTotals();
  const otherUsageBuckets = new Map<string, UsageKindBucket>();
  const toolResultTotals = createUsageTotals();
  let primaryCacheWarmRequestCount = 0;
  const primaryCoverage: UsageCoverage = { assistantMessages: 0, withUsage: 0, withoutUsage: 0 };
  const modelUsage = new Map<string, ModelUsage>();
  const toolUsage = new Map<string, ToolUsage>();
  const toolSourceUsage = new Map<
    string,
    { source: ToolSourceEstimate; callCount: number; approxTokens: number; tools: Set<string> }
  >();
  const timeline: MutableTurn[] = [];
  let currentTurn: MutableTurn | undefined;
  let totalToolResults = 0;
  let totalToolErrors = 0;
  let mcpProxyCalls = 0;
  let mcpDirectCalls = 0;

  // Cache-miss detection is kept separate so the session aggregation below only coordinates it.
  const cacheMissAnalyzer = createCacheMissAnalyzer(priceSource);

  for (const entry of entries) {
    // Cache-miss detection: compaction and branch_summary legitimately change context — clear prev.
    if (entry.type === "compaction" || entry.type === "branch_summary") {
      cacheMissAnalyzer.reset();
    }

    if (entry.type === "compaction" || entry.type === "branch_summary") {
      // Summary generation is provider spend but not an assistant turn.
      const usage = normalizeUsage((entry as { usage?: unknown }).usage);
      if (usage) {
        addUsage(primaryTotals, usage, { turns: 0, assistantMessages: 0 });
        addUsage(primarySummaryUsage, usage, { turns: 0, assistantMessages: 0 });
      }
      continue;
    }

    if (entry.type === "usage") {
      // Pi counts every usage entry toward session totals; unknown kinds are normal usage.
      const usage = normalizeUsage(entry.usage);
      const isCacheWarm = entry.kind === "cache_warm";
      if (usage) {
        // Usage entries represent provider spend but not an assistant turn.
        // Include their tokens/cost in primary totals and model attribution while
        // keeping turn/message counts tied to assistant messages.
        addUsage(primaryTotals, usage, { turns: 0, assistantMessages: 0 });
        if (isCacheWarm) {
          addUsage(primaryCacheWarmUsage, usage, { turns: 0, assistantMessages: 0 });
          primaryCacheWarmRequestCount += 1;
        } else {
          addUsage(primaryOtherUsage, usage, { turns: 0, assistantMessages: 0 });
          addUsageKindBucket(otherUsageBuckets, entry, usage);
        }
        if (typeof entry.model === "string" && entry.model.length > 0) {
          addModelUsage(modelUsage, {
            provider: typeof entry.provider === "string" ? entry.provider : undefined,
            modelId: entry.model,
            source: "primary",
            usage,
            countAsTurn: 0,
            countAsAssistantMessage: 0,
          });
        }
      }
      if (isCacheWarm) {
        // Pi's native warmer is the previous provider request for cache-miss
        // purposes. It must replace the prior assistant baseline without advancing
        // the assistant turn index. Other kinds do not touch the cache baseline.
        cacheMissAnalyzer.recordCacheWarm(
          { usage: entry.usage, provider: entry.provider, model: entry.model },
          entry.timestamp,
        );
      }
      continue;
    }

    if (entry.type !== "message") {
      continue;
    }

    const { message } = entry;
    if (message.role === "assistant") {
      const usage = normalizeUsage(message.usage);
      const turnUsage = usage ?? createUsageTotals();
      primaryCoverage.assistantMessages += 1;
      if (usage) {
        primaryCoverage.withUsage += 1;
        addUsage(primaryTotals, usage, { turns: 1, assistantMessages: 1 });
        addUsage(primaryAssistantUsage, usage, { turns: 1, assistantMessages: 1 });
      } else {
        primaryCoverage.withoutUsage += 1;
        primaryTotals.turns += 1;
        primaryTotals.assistantMessages += 1;
        primaryAssistantUsage.turns += 1;
        primaryAssistantUsage.assistantMessages += 1;
      }

      // Cache-miss detection is primary-session-only.
      cacheMissAnalyzer.record(message, entry.timestamp);

      const activeBranch = true;
      const turn: MutableTurn = {
        turnIndex: timeline.length + 1,
        entryId: entry.id,
        timestamp: entry.timestamp,
        activeBranch,
        provider: typeof message.provider === "string" ? message.provider : undefined,
        modelId: assistantModelId(message),
        stopReason: typeof message.stopReason === "string" ? message.stopReason : undefined,
        usageReported: usage != null,
        usage: turnUsage,
        toolCalls: { total: 0, mcp: 0, byTool: [] },
        toolResults: { total: 0, errors: 0 },
        toolCallCounts: new Map(),
      };
      timeline.push(turn);
      currentTurn = turn;

      const attributedModelId = assistantModelId(message);
      if (attributedModelId !== undefined) {
        addModelUsage(modelUsage, {
          provider: typeof message.provider === "string" ? message.provider : undefined,
          modelId: attributedModelId,
          source: "primary",
          usage: usage ?? createUsageTotals(),
          countAsTurn: 1,
          countAsAssistantMessage: 1,
        });
      }

      if (Array.isArray(message.content)) {
        for (const block of message.content) {
          if (block?.type !== "toolCall" || typeof block.name !== "string") {
            continue;
          }

          const source = estimateToolSource(block.name, toolCatalogByName.get(block.name));
          const existing = toolUsage.get(block.name) ?? {
            toolName: block.name,
            callCount: 0,
            resultCount: 0,
            errorCount: 0,
            approxTokens: 0,
            nestedUsage: createUsageTotals(),
            nestedUsageResultCount: 0,
            mcp: source.kind === "mcp-proxy" || source.kind === "mcp-direct",
            source,
          };
          existing.callCount += 1;
          const argApproxTokens = Math.ceil(safeArgChars(block.arguments) / CHARS_PER_TOKEN);
          existing.approxTokens += argApproxTokens;
          toolUsage.set(block.name, existing);

          const sourceBucket = toolSourceUsage.get(source.key) ?? {
            source,
            callCount: 0,
            approxTokens: 0,
            tools: new Set<string>(),
          };
          sourceBucket.callCount += 1;
          sourceBucket.approxTokens += argApproxTokens;
          sourceBucket.tools.add(block.name);
          toolSourceUsage.set(source.key, sourceBucket);

          turn.toolCalls.total += 1;
          turn.toolCallCounts.set(block.name, (turn.toolCallCounts.get(block.name) ?? 0) + 1);
          if (source.kind === "mcp-proxy" || source.kind === "mcp-direct") {
            turn.toolCalls.mcp += 1;
            if (source.kind === "mcp-proxy") {
              mcpProxyCalls += 1;
            } else {
              mcpDirectCalls += 1;
            }
          }
        }
      }
      continue;
    }

    if (message.role !== "toolResult") {
      continue;
    }

    totalToolResults += 1;
    if (message.isError) {
      totalToolErrors += 1;
    }
    if (currentTurn) {
      currentTurn.toolResults.total += 1;
      if (message.isError) {
        currentTurn.toolResults.errors += 1;
      }
    }

    if (typeof message.toolName === "string") {
      const source = estimateToolSource(message.toolName, toolCatalogByName.get(message.toolName));
      const existing = toolUsage.get(message.toolName) ?? {
        toolName: message.toolName,
        callCount: 0,
        resultCount: 0,
        errorCount: 0,
        approxTokens: 0,
        nestedUsage: createUsageTotals(),
        nestedUsageResultCount: 0,
        mcp: source.kind === "mcp-proxy" || source.kind === "mcp-direct",
        source,
      };
      existing.resultCount += 1;
      if (message.isError) {
        existing.errorCount += 1;
      }
      const resultApproxTokens = Math.ceil(resultContentChars(message.content) / CHARS_PER_TOKEN);
      existing.approxTokens += resultApproxTokens;
      toolUsage.set(message.toolName, existing);
      const resultSourceBucket = toolSourceUsage.get(source.key);
      if (resultSourceBucket) {
        resultSourceBucket.approxTokens += resultApproxTokens;
      }
    }

    // Pi-standard ToolResultMessage.usage is the source of truth for tool spend.
    const nestedUsage = normalizeUsage((message as { usage?: unknown }).usage);
    if (nestedUsage) {
      addUsage(toolResultTotals, nestedUsage, { turns: 0, assistantMessages: 0 });
      const toolName = typeof message.toolName === "string" ? message.toolName : "unknown";
      const toolEntry = toolUsage.get(toolName);
      if (toolEntry) {
        addUsage(toolEntry.nestedUsage, nestedUsage, { turns: 0, assistantMessages: 0 });
        toolEntry.nestedUsageResultCount += 1;
      }
    }
  }

  const renderedTimeline = timeline.map(({ toolCallCounts, ...turn }) => ({
    ...turn,
    toolCalls: {
      ...turn.toolCalls,
      byTool: [...toolCallCounts.entries()]
        .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
        .map(([toolName, count]) => ({ toolName, count })),
    },
  }));

  const combinedTotals = cloneUsageTotals(primaryTotals);
  // Native Pi records are the source of truth.
  addUsage(combinedTotals, toolResultTotals);

  // Compute per-tool observed wall-clock latency from paired call/result events.
  // pairToolCalls is pure (no I/O) and operates on the same in-memory entries already
  // available here — no new plumbing or disk reads are required.
  const pairing = pairToolCalls(entries as unknown[]);
  const latencyMsByTool = new Map<string, number[]>();
  for (const pair of pairing.toolPairs) {
    const bucket = latencyMsByTool.get(pair.toolName);
    if (bucket) {
      bucket.push(pair.observedLatencyMs);
    } else {
      latencyMsByTool.set(pair.toolName, [pair.observedLatencyMs]);
    }
  }
  for (const [toolName, latencies] of latencyMsByTool) {
    const toolEntry = toolUsage.get(toolName);
    if (!toolEntry) {
      continue;
    }
    latencies.sort((left, right) => left - right);
    const medianMs = computeMedian(latencies) ?? 0;
    const maxMs = latencies[latencies.length - 1] ?? 0;
    toolEntry.observedLatency = { medianMs, maxMs, pairedCount: latencies.length };
  }

  return {
    cacheMisses: cacheMissAnalyzer.summarize(),
    session: {
      sessionId,
      sessionName,
      startedAt,
      entryCount: allEntries.length,
      branchEntryCount: entries.length,
      leafCount,
      activeLeafId,
      scope,
      assistantTurnsOnActiveBranch: timeline.length,
      assistantTurnsOffActiveBranch: Math.max(0, wholeSessionAssistantTurns - timeline.length),
    },
    totals: {
      primary: primaryTotals,
      toolResults: toolResultTotals,
      combined: combinedTotals,
    },
    primaryAssistant: {
      usage: primaryTotals,
      assistantTurnUsage: primaryAssistantUsage,
      cacheWarmUsage: primaryCacheWarmUsage,
      summaryUsage: primarySummaryUsage,
      otherUsage: primaryOtherUsage,
      otherUsageByKind: [...otherUsageBuckets.values()].sort(
        (left, right) =>
          right.usage.totalTokens - left.usage.totalTokens || left.key.localeCompare(right.key),
      ),
      cacheWarmRequestCount: primaryCacheWarmRequestCount,
      usageCoverage: primaryCoverage,
      models: sortModelUsage(
        [...modelUsage.values()].filter((model) => model.source === "primary"),
      ),
      timeline: renderedTimeline,
    },
    tools: {
      precision: "estimated",
      totalCalls: [...toolUsage.values()].reduce((sum, tool) => sum + tool.callCount, 0),
      totalResults: totalToolResults,
      totalErrors: totalToolErrors,
      mcpCalls: mcpProxyCalls + mcpDirectCalls,
      mcpProxyCalls,
      mcpDirectCalls,
      byTool: [...toolUsage.values()].sort(
        (left, right) =>
          right.approxTokens - left.approxTokens ||
          right.callCount - left.callCount ||
          right.resultCount - left.resultCount ||
          left.toolName.localeCompare(right.toolName),
      ),
      mcpApproxTokens: [...toolUsage.values()].reduce(
        (sum, tool) => (tool.mcp ? sum + tool.approxTokens : sum),
        0,
      ),
      totalToolApproxTokens: [...toolUsage.values()].reduce(
        (sum, tool) => sum + tool.approxTokens,
        0,
      ),
      bySource: [...toolSourceUsage.values()]
        .map((bucket) => ({
          source: bucket.source,
          callCount: bucket.callCount,
          approxTokens: bucket.approxTokens,
          tools: [...bucket.tools].sort((left, right) => left.localeCompare(right)),
        }))
        .sort(
          (left, right) =>
            right.callCount - left.callCount || left.source.label.localeCompare(right.source.label),
        ),
    },
    caveats: [
      "Primary token and cost totals use provider-reported assistant usage plus session usage entries (cache_warm and other kinds) and compaction/branch-summary spend; usage entries are not assistant messages or turns.",
      "Totals use only Pi-native records on the active branch (assistant usage, usage entries, compaction/branch-summary usage, ToolResultMessage.usage). Sibling branches are excluded. Tokens are input + output + cacheRead + cacheWrite; assistant spend is grouped by responseModel ?? model.",
      "Tool, MCP, and source attribution are estimates derived from tool names and the current tool catalog.",
      "Tool I/O token counts are estimated from payload size (~4 chars/token), are not provider-reported, and reflect model-visible tool arguments and result content rather than turn-level token attribution.",
      "Nested spend (LLM calls made inside tools) appears only where Pi attached usage to the tool result; it is shown per tool and is not attributed to individual agents.",
    ],
  };
}

function createCacheMissAnalyzer(priceSource?: ModelPriceSource): CacheMissAnalyzer {
  const state: CacheMissAnalysisState = {
    assistantTurnIndex: 0,
    events: [],
    totalMissedTokens: 0,
    totalMissedCost: 0,
  };

  const updatePreviousFromUsage = (
    message: CacheMissMessage,
    timestamp: string,
    reportedCache: boolean,
  ): void => {
    const rawMsgUsage = isRecord(message.usage) ? message.usage : undefined;
    const cmInput = numberFromUnknown(rawMsgUsage?.input ?? rawMsgUsage?.inputTokens) ?? 0;
    const cmCacheRead =
      numberFromUnknown(
        rawMsgUsage?.cacheRead ??
          rawMsgUsage?.cacheReadTokens ??
          rawMsgUsage?.cache_read_input_tokens ??
          rawMsgUsage?.cacheReadInputTokens,
      ) ?? 0;
    const cmCacheWrite =
      numberFromUnknown(
        rawMsgUsage?.cacheWrite ??
          rawMsgUsage?.cacheWriteTokens ??
          rawMsgUsage?.cache_creation_input_tokens ??
          rawMsgUsage?.cacheWriteInputTokens,
      ) ?? 0;
    const cmPromptTokens = cmInput + cmCacheRead + cmCacheWrite;
    if (cmPromptTokens <= 0) return;

    const cmProvider = typeof message.provider === "string" ? message.provider : "";
    const cmModel = typeof message.model === "string" ? message.model : "";
    const cmTimestampMs = Date.parse(timestamp);
    state.previous = {
      promptTokens: cmPromptTokens,
      timestamp: Number.isFinite(cmTimestampMs) ? cmTimestampMs : 0,
      modelKey: `${cmProvider}/${cmModel}`,
      reportedCache: reportedCache || cmCacheRead + cmCacheWrite > 0,
    };
  };

  return {
    reset() {
      // Compaction and branch_summary legitimately change context, so clear the previous baseline.
      state.previous = undefined;
    },
    record(message, timestamp) {
      // Cache-miss detection is ported from pi-coding-agent@0.80.6 core/cache-stats.
      // Raw per-message cost breakdown is read directly here; normalizeUsage collapses
      // cost to a single total and is NOT sufficient for the per-component rate math.
      const rawMsgUsage = isRecord(message.usage) ? message.usage : undefined;
      const cmInput = numberFromUnknown(rawMsgUsage?.input ?? rawMsgUsage?.inputTokens) ?? 0;
      const cmCacheRead =
        numberFromUnknown(
          rawMsgUsage?.cacheRead ??
            rawMsgUsage?.cacheReadTokens ??
            rawMsgUsage?.cache_read_input_tokens ??
            rawMsgUsage?.cacheReadInputTokens,
        ) ?? 0;
      const cmCacheWrite =
        numberFromUnknown(
          rawMsgUsage?.cacheWrite ??
            rawMsgUsage?.cacheWriteTokens ??
            rawMsgUsage?.cache_creation_input_tokens ??
            rawMsgUsage?.cacheWriteInputTokens,
        ) ?? 0;
      const cmPromptTokens = cmInput + cmCacheRead + cmCacheWrite;

      const rawCost = isRecord(rawMsgUsage?.cost) ? rawMsgUsage.cost : undefined;
      const cmCostInput = numberFromUnknown(rawCost?.input) ?? 0;
      const cmCostCacheWrite = numberFromUnknown(rawCost?.cacheWrite) ?? 0;
      const cmCostCacheRead = numberFromUnknown(rawCost?.cacheRead) ?? 0;

      const cmProvider = typeof message.provider === "string" ? message.provider : "";
      const cmModel = typeof message.model === "string" ? message.model : "";
      const cmModelKey = `${cmProvider}/${cmModel}`;
      const cmTimestampMs = Date.parse(timestamp);
      const cmTimestamp = Number.isFinite(cmTimestampMs) ? cmTimestampMs : 0;
      const previous = state.previous;

      // Evaluate miss: skip when no prev, zero promptTokens, or no cache activity ever seen.
      if (
        previous !== undefined &&
        cmPromptTokens > 0 &&
        !(cmCacheRead + cmCacheWrite === 0 && !previous.reportedCache)
      ) {
        const missedTokens = Math.min(previous.promptTokens, cmPromptTokens) - cmCacheRead;
        if (missedTokens > NOISE_FLOOR_TOKENS) {
          const paidTokens = cmInput + cmCacheWrite;
          const paidPerToken = paidTokens > 0 ? (cmCostInput + cmCostCacheWrite) / paidTokens : 0;
          const readPerToken =
            cmCacheRead > 0
              ? cmCostCacheRead / cmCacheRead
              : (priceSource?.find(cmProvider, cmModel)?.cost.cacheRead ?? 0) / 1_000_000;
          const missedCost = missedTokens * Math.max(0, paidPerToken - readPerToken);
          const idleMs = Math.max(0, cmTimestamp - previous.timestamp);
          const modelChanged = cmModelKey !== previous.modelKey;
          state.events.push({
            turnIndex: state.assistantTurnIndex,
            idleMs,
            modelChanged,
            missedTokens,
            missedCost,
          });
          state.totalMissedTokens += missedTokens;
          state.totalMissedCost += missedCost;
        }
      }

      // Update prev for next iteration (only when promptTokens > 0).
      updatePreviousFromUsage(message, timestamp, previous?.reportedCache ?? false);
      state.assistantTurnIndex += 1;
    },
    recordCacheWarm(message, timestamp) {
      // Pi's cache warmer appends a usage entry for a provider request that is
      // newer than the last assistant message. It is a new cache baseline, not
      // an assistant turn and therefore does not advance assistantTurnIndex.
      updatePreviousFromUsage(message, timestamp, true);
    },
    summarize() {
      const worstMisses = [...state.events]
        .sort((a, b) => b.missedTokens - a.missedTokens)
        .slice(0, 10);
      return {
        missedTokens: state.totalMissedTokens,
        missedCost: state.totalMissedCost,
        missCount: state.events.length,
        worst: worstMisses,
      };
    },
  };
}

function createUsageTotals(): UsageTotals {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    totalTokens: 0,
    costUsd: 0,
    turns: 0,
    assistantMessages: 0,
  };
}

function cloneUsageTotals(usage: UsageTotals): UsageTotals {
  return { ...usage };
}

/** Pi groups assistant spend by `responseModel ?? model`. */
function assistantModelId(message: unknown): string | undefined {
  const record = message as { responseModel?: unknown; model?: unknown };
  const value = record.responseModel ?? record.model;
  return typeof value === "string" ? value : undefined;
}

function addUsage(
  target: UsageTotals,
  usage: UsageTotals,
  counts: { turns?: number; assistantMessages?: number } = {},
): void {
  target.inputTokens += usage.inputTokens;
  target.outputTokens += usage.outputTokens;
  target.cacheReadTokens += usage.cacheReadTokens;
  target.cacheWriteTokens += usage.cacheWriteTokens;
  target.totalTokens += usage.totalTokens;
  target.costUsd += usage.costUsd;
  target.turns += counts.turns ?? usage.turns;
  target.assistantMessages += counts.assistantMessages ?? usage.assistantMessages;
}

function normalizeUsage(value: unknown): UsageTotals | undefined {
  if (!isRecord(value)) {
    return undefined;
  }

  const inputTokens = numberFromUnknown(value.input ?? value.inputTokens) ?? 0;
  const outputTokens = numberFromUnknown(value.output ?? value.outputTokens) ?? 0;
  const cacheReadTokens =
    numberFromUnknown(
      value.cacheRead ??
        value.cacheReadTokens ??
        value.cache_read_input_tokens ??
        value.cacheReadInputTokens,
    ) ?? 0;
  const cacheWriteTokens =
    numberFromUnknown(
      value.cacheWrite ??
        value.cacheWriteTokens ??
        value.cache_creation_input_tokens ??
        value.cacheWriteInputTokens,
    ) ?? 0;
  const costUsd = costFromUnknown(value.cost) ?? numberFromUnknown(value.costUsd) ?? 0;
  const turns = numberFromUnknown(value.turns) ?? 0;
  const assistantMessages = numberFromUnknown(value.assistantMessages) ?? turns;
  const hasAnyUsageField =
    "input" in value ||
    "inputTokens" in value ||
    "output" in value ||
    "outputTokens" in value ||
    "cacheRead" in value ||
    "cacheReadTokens" in value ||
    "cacheWrite" in value ||
    "cacheWriteTokens" in value ||
    "cache_read_input_tokens" in value ||
    "cache_creation_input_tokens" in value ||
    "cost" in value;
  if (!hasAnyUsageField) {
    return undefined;
  }

  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheWriteTokens,
    // Pi's rule: total = input + output + cacheRead + cacheWrite, even when all are zero; a
    // reported total field is never used.
    totalTokens: inputTokens + outputTokens + cacheReadTokens + cacheWriteTokens,
    costUsd,
    turns,
    assistantMessages,
  };
}

function costFromUnknown(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }
  if (!isRecord(value)) {
    return undefined;
  }
  const explicitTotal = numberFromUnknown(value.total);
  if (explicitTotal != null) {
    return explicitTotal;
  }
  const input = numberFromUnknown(value.input) ?? 0;
  const output = numberFromUnknown(value.output) ?? 0;
  const cacheRead = numberFromUnknown(value.cacheRead) ?? 0;
  const cacheWrite = numberFromUnknown(value.cacheWrite) ?? 0;
  if (!("input" in value || "output" in value || "cacheRead" in value || "cacheWrite" in value)) {
    return undefined;
  }
  return input + output + cacheRead + cacheWrite;
}

function numberFromUnknown(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function collectActiveBranchIds(
  activeLeafId: string | null | undefined,
  byId: Map<string, SessionEntry>,
): Set<string> {
  const branch = new Set<string>();
  if (!activeLeafId) {
    return branch;
  }
  let currentId: string | null | undefined = activeLeafId;
  while (currentId) {
    if (branch.has(currentId)) {
      break;
    }
    branch.add(currentId);
    currentId = byId.get(currentId)?.parentId;
  }
  return branch;
}

function estimateToolSource(toolName: string, catalogEntry?: ToolCatalogEntry): ToolSourceEstimate {
  // Only fixed category labels are exposed; raw source specifiers and paths never reach the report.
  const mcpKind = getMcpToolKind(toolName, catalogEntry);

  if (mcpKind === "proxy") {
    return { key: "mcp-proxy", label: "MCP proxy", kind: "mcp-proxy", estimated: true };
  }
  if (mcpKind === "direct") {
    return { key: "mcp-direct", label: "MCP direct", kind: "mcp-direct", estimated: true };
  }
  if (BUILT_IN_TOOL_NAMES.has(toolName)) {
    return { key: "built-in", label: "Built-in tools", kind: "built-in", estimated: true };
  }
  if (catalogEntry?.sourceInfo) {
    return { key: "extension", label: "Extension", kind: "extension", estimated: true };
  }
  return { key: "unknown", label: "Unknown source", kind: "unknown", estimated: true };
}

function addModelUsage(
  store: Map<string, ModelUsage>,
  input: {
    provider?: string;
    modelId: string;
    source: "primary";
    usage: UsageTotals;
    countAsTurn: number;
    countAsAssistantMessage: number;
  },
): void {
  const key = `${input.source}:${input.provider ? `${input.provider}/` : ""}${input.modelId}`;
  const existing = store.get(key) ?? {
    key: input.provider ? `${input.provider}/${input.modelId}` : input.modelId,
    provider: input.provider,
    modelId: input.modelId,
    source: input.source,
    usage: createUsageTotals(),
  };
  addUsage(existing.usage, input.usage, {
    turns: input.countAsTurn,
    assistantMessages: input.countAsAssistantMessage,
  });
  store.set(key, existing);
}

function addUsageKindBucket(
  store: Map<string, UsageKindBucket>,
  entry: { kind: unknown; note?: unknown; provider?: unknown; model?: unknown },
  usage: UsageTotals,
): void {
  const kind = typeof entry.kind === "string" && entry.kind.length > 0 ? entry.kind : "unknown";
  const note =
    typeof entry.note === "string" && entry.note.trim().length > 0 ? entry.note.trim() : undefined;
  const provider = typeof entry.provider === "string" ? entry.provider : undefined;
  const modelId = typeof entry.model === "string" && entry.model ? entry.model : undefined;
  const label = note ? `${kind}: ${note}` : kind;
  const key = `${label}|${provider ?? ""}/${modelId ?? ""}`;
  const bucket = store.get(key) ?? {
    key,
    kind,
    note,
    label,
    provider,
    modelId,
    entryCount: 0,
    usage: createUsageTotals(),
  };
  bucket.entryCount += 1;
  addUsage(bucket.usage, usage, { turns: 0, assistantMessages: 0 });
  store.set(key, bucket);
}

function sortModelUsage(models: ModelUsage[]): ModelUsage[] {
  return models.sort(
    (left, right) =>
      right.usage.totalTokens - left.usage.totalTokens ||
      right.usage.turns - left.usage.turns ||
      left.key.localeCompare(right.key),
  );
}

/**
 * Serialize tool-call arguments to JSON and return the character length.
 * Returns 0 if arguments are absent or not serializable.
 * Only the character count is used — raw payload text is never stored.
 */
function safeArgChars(args: unknown): number {
  if (args == null) {
    return 0;
  }
  try {
    return JSON.stringify(args).length;
  } catch {
    return 0;
  }
}

/**
 * Sum the character length of all text items in a tool-result content array.
 * Image and other non-text items are excluded — only derived counts are used.
 */
function resultContentChars(content: unknown): number {
  if (!Array.isArray(content)) {
    return 0;
  }
  let total = 0;
  for (const item of content) {
    if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
      total += item.text.length;
    }
  }
  return total;
}

// ---------------------------------------------------------------------------
// Targeted exports for consumers (e.g. report renderers)
// ---------------------------------------------------------------------------

/**
 * Create a zeroed {@link UsageTotals} record.
 * Exported for use by sibling modules that need to accumulate usage without
 * duplicating the shape definition.
 */
export { createUsageTotals };

/**
 * Mutate `target` by adding the values in `usage`.
 * Exported for use by sibling modules; see {@link UsageTotals}.
 */
export { addUsage };

/**
 * Parse a raw `message.usage` value from a session entry into a
 * {@link UsageTotals}, normalising the many field-name variants produced
 * by different providers. Returns `undefined` when `value` contains no
 * recognisable usage fields.
 * Exported for use by sibling modules.
 */
export { normalizeUsage };
