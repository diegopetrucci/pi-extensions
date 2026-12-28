// Generated copy of shared/cli-usage/cli-usage.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { Usage } from "@earendil-works/pi-ai";
export type UsageOptions = { countTurn?: boolean; updateContextTokens?: boolean };

export interface UsageStats extends Pick<
  Usage,
  "input" | "output" | "cacheRead" | "cacheWrite" | "cacheWrite1h" | "reasoning" | "totalTokens"
> {
  cost: number;
  costInput: number;
  costOutput: number;
  costCacheRead: number;
  costCacheWrite: number;
  /** Undefined = no usage recorded; true only if every record was provider-billed. */
  costFromProvider?: boolean;
  turns: number;
  contextTokens: number;
}

export function createEmptyUsage(): UsageStats {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: 0,
    costInput: 0,
    costOutput: 0,
    costCacheRead: 0,
    costCacheWrite: 0,
    turns: 0,
    contextTokens: 0,
  };
}

function cloneUsageStats(stats: UsageStats): UsageStats {
  return { ...stats };
}

export function mergeUsageStats(target: UsageStats, source: UsageStats | undefined): UsageStats {
  if (!source) return target;
  target.input += source.input;
  target.output += source.output;
  target.cacheRead += source.cacheRead;
  target.cacheWrite += source.cacheWrite;
  if (source.cacheWrite1h !== undefined) {
    target.cacheWrite1h = (target.cacheWrite1h ?? 0) + source.cacheWrite1h;
  }
  if (source.reasoning !== undefined) {
    target.reasoning = (target.reasoning ?? 0) + source.reasoning;
  }
  target.totalTokens += source.totalTokens;
  target.cost += source.cost;
  target.costInput += source.costInput;
  target.costOutput += source.costOutput;
  target.costCacheRead += source.costCacheRead;
  target.costCacheWrite += source.costCacheWrite;
  if (source.costFromProvider !== undefined) {
    target.costFromProvider = (target.costFromProvider ?? true) && source.costFromProvider;
  }
  target.turns += source.turns;
  target.contextTokens = source.contextTokens || target.contextTokens;
  return target;
}

export function usageStatsToToolUsage(stats: UsageStats): Usage {
  return {
    input: stats.input,
    output: stats.output,
    cacheRead: stats.cacheRead,
    cacheWrite: stats.cacheWrite,
    ...(stats.cacheWrite1h !== undefined ? { cacheWrite1h: stats.cacheWrite1h } : {}),
    ...(stats.reasoning !== undefined ? { reasoning: stats.reasoning } : {}),
    totalTokens: stats.totalTokens,
    cost: {
      input: stats.costInput,
      output: stats.costOutput,
      cacheRead: stats.costCacheRead,
      cacheWrite: stats.costCacheWrite,
      total: stats.cost,
      ...(stats.costFromProvider === true ? { totalFromProvider: true } : {}),
    },
  };
}

export function addUsageStats(
  target: UsageStats,
  source: Usage | undefined,
  options: UsageOptions = {},
): void {
  if (!source) return;
  if (options.countTurn) target.turns += 1;
  target.input += source.input || 0;
  target.output += source.output || 0;
  target.cacheRead += source.cacheRead || 0;
  target.cacheWrite += source.cacheWrite || 0;
  if (source.cacheWrite1h !== undefined) {
    target.cacheWrite1h = (target.cacheWrite1h ?? 0) + source.cacheWrite1h;
  }
  if (source.reasoning !== undefined) {
    target.reasoning = (target.reasoning ?? 0) + source.reasoning;
  }
  target.totalTokens += source.totalTokens || 0;
  target.cost += source.cost?.total || 0;
  target.costInput += source.cost?.input || 0;
  target.costOutput += source.cost?.output || 0;
  target.costCacheRead += source.cost?.cacheRead || 0;
  target.costCacheWrite += source.cost?.cacheWrite || 0;
  target.costFromProvider =
    (target.costFromProvider ?? true) && source.cost?.totalFromProvider === true;
  if (options.updateContextTokens) {
    target.contextTokens = source.totalTokens || target.contextTokens;
  }
}
export function usageSnapshot<T extends { usage: UsageStats }>(details: T, aggregate: UsageStats) {
  const usage = cloneUsageStats(aggregate);
  return { details: { ...details, usage }, usage: usageStatsToToolUsage(usage) };
}
