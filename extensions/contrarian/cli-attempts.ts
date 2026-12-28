// Generated copy of shared/child-usage/cli-attempts.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { TextContent } from "@earendil-works/pi-ai";
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { type UsageStats, createEmptyUsage, mergeUsageStats, usageSnapshot } from "./cli-usage.ts";
import type { selectionThinking } from "./subagent-thinking.ts";

export type CliSelection = ReturnType<typeof selectionThinking> & {
  modelRef: string;
  provider: string;
  modelId: string;
  modelName?: string;
  autoSelected: boolean;
  selectionReason: string;
};

export type CliDetails = CliSelection & {
  includeBash: boolean;
  usage: UsageStats;
  stderr: string;
  exitCode: number;
  durationMs: number;
  cwd: string;
};

export interface CliUiRun {
  task: string;
  includeBash: boolean;
  startedAt: number;
  selection?: CliSelection;
  preview?: string;
}

function formatTokens(count: number): string {
  if (count < 1000) return count.toString();
  if (count < 10000) return `${(count / 1000).toFixed(1)}k`;
  if (count < 1000000) return `${Math.round(count / 1000)}k`;
  return `${(count / 1000000).toFixed(1)}M`;
}

export function formatDuration(durationMs: number): string {
  if (durationMs < 1000) return `${durationMs}ms`;
  if (durationMs < 60_000) return `${(durationMs / 1000).toFixed(1)}s`;
  return `${(durationMs / 60_000).toFixed(1)}m`;
}

export function formatUsage(stats: UsageStats): string {
  const parts: string[] = [];
  if (stats.turns) parts.push(`${stats.turns} turn${stats.turns === 1 ? "" : "s"}`);
  if (stats.input) parts.push(`↑${formatTokens(stats.input)}`);
  if (stats.output) parts.push(`↓${formatTokens(stats.output)}`);
  if (stats.cacheRead) parts.push(`R${formatTokens(stats.cacheRead)}`);
  if (stats.cacheWrite) parts.push(`W${formatTokens(stats.cacheWrite)}`);
  if (stats.reasoning) parts.push(`T${formatTokens(stats.reasoning)}`);
  if (stats.cost) parts.push(`$${stats.cost.toFixed(4)}`);
  if (stats.contextTokens) parts.push(`ctx:${formatTokens(stats.contextTokens)}`);
  return parts.join(" ");
}

type Candidate = Pick<CliSelection, "provider" | "modelId" | "modelRef" | "selectionReason">;

export type CliUpdate<D = CliDetails> = { content: TextContent[]; details: D };
export type CliOutcome<D = CliDetails> =
  | { ok: true; output: string; details: D }
  | { ok: false; error: string; details: D; modelUnavailable?: boolean };

export function cliAttempts<T extends Candidate, D extends { usage: UsageStats }>(
  keyFor: (model: { provider: string; id: string }) => string,
) {
  const attempts: T[] = [];
  const seen = new Set<string>();
  const aggregate = createEmptyUsage();
  function pushAttempt(candidate: T | undefined) {
    if (!candidate) return;
    const key = keyFor({ provider: candidate.provider, id: candidate.modelId });
    if (seen.has(key)) return;
    seen.add(key);
    attempts.push(candidate);
  }

  function finalizeResult(result: CliUpdate<D>): AgentToolResult<D> {
    return { ...result, ...usageSnapshot(result.details, aggregate) };
  }

  async function run(
    signal: AbortSignal | undefined,
    invoke: (candidate: T) => Promise<CliOutcome<D>>,
  ) {
    for (const [index, selection] of attempts.entries()) {
      const previous = attempts[index - 1];
      const attempt = previous
        ? {
            ...selection,
            selectionReason: `${selection.selectionReason} (Fell back from ${previous.modelRef} after a model-availability error.)`,
          }
        : selection;
      const result = await invoke(attempt);
      mergeUsageStats(aggregate, result.details.usage);
      if (!result.ok && result.modelUnavailable && !signal?.aborted && index + 1 < attempts.length)
        continue;
      return finalizeResult({
        content: [{ type: "text", text: result.ok ? result.output : result.error }],
        details: result.details,
      });
    }
    throw new Error("No model candidates available.");
  }

  return { pushAttempt, finalizeResult, run };
}
