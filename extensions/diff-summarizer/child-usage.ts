// Generated copy of shared/child-usage/child-usage.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { Usage } from "@earendil-works/pi-ai";

export function createEmptyUsage(): Usage {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

// Tracks whether every usage record added to an accumulator was provider-billed.
// Absent entry = empty accumulator (flag omitted).
const providerBilledCostState = new WeakMap<Usage, boolean>();

function amount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function addUsage(total: Usage, usage: Usage): void {
  total.input += amount(usage.input);
  total.output += amount(usage.output);
  total.cacheRead += amount(usage.cacheRead);
  total.cacheWrite += amount(usage.cacheWrite);
  if (usage.cacheWrite1h !== undefined)
    total.cacheWrite1h = (total.cacheWrite1h ?? 0) + amount(usage.cacheWrite1h);
  if (usage.reasoning !== undefined)
    total.reasoning = (total.reasoning ?? 0) + amount(usage.reasoning);
  if (usage.imageOutput !== undefined)
    total.imageOutput = (total.imageOutput ?? 0) + amount(usage.imageOutput);
  // Preserve a reported provider total, even when it excludes cached input.
  // For partial records use Pi's four disjoint token components.
  total.totalTokens += Number.isFinite(usage.totalTokens)
    ? usage.totalTokens
    : amount(usage.input) +
      amount(usage.output) +
      amount(usage.cacheRead) +
      amount(usage.cacheWrite);
  total.cost.input += amount(usage.cost?.input);
  total.cost.output += amount(usage.cost?.output);
  total.cost.cacheRead += amount(usage.cost?.cacheRead);
  total.cost.cacheWrite += amount(usage.cost?.cacheWrite);
  const hasCostTotal = Number.isFinite(usage.cost?.total);
  total.cost.total += hasCostTotal
    ? usage.cost.total
    : amount(usage.cost?.input) +
      amount(usage.cost?.output) +
      amount(usage.cost?.cacheRead) +
      amount(usage.cost?.cacheWrite);
  const allProviderBilled =
    (providerBilledCostState.get(total) ?? true) &&
    hasCostTotal &&
    usage.cost?.totalFromProvider === true;
  providerBilledCostState.set(total, allProviderBilled);
  if (allProviderBilled) total.cost.totalFromProvider = true;
  else delete total.cost.totalFromProvider;
}

// Cache refreshes are separate provider requests, never assistant turns.
export function cacheWarmEntry(event: unknown) {
  const e = event as {
    type?: string;
    entry?: { type?: string; kind?: string; usage?: Usage; model?: string; provider?: string };
  };
  if (e?.type === "entry_appended" && e.entry?.type === "usage" && e.entry.kind === "cache_warm")
    return e.entry;
}

export function addAssistantMessageUsage(total: Usage, message: unknown): void {
  const assistant = message as { role?: unknown; usage?: unknown };
  if (assistant?.role !== "assistant" || !assistant.usage || typeof assistant.usage !== "object")
    return;
  addUsage(total, assistant.usage as Usage);
}
export function addSessionEventUsage(total: Usage, event: unknown): void {
  const warm = cacheWarmEntry(event);
  if (warm?.usage) return addUsage(total, warm.usage);
  const sessionEvent = event as { type?: string; message?: unknown; result?: { usage?: Usage } };
  if (sessionEvent?.type === "message_end")
    return void addAssistantMessageUsage(total, sessionEvent.message);
  if (sessionEvent?.type === "compaction_end" && sessionEvent.result?.usage)
    addUsage(total, sessionEvent.result.usage);
}
