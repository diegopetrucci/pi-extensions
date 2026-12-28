// Generated copy of shared/model-selection/model-ranking.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { ModelPattern, ProviderPreferences } from "./model-preferences.ts";
import type { ModelIdentity } from "./model-scope.ts";

export type SelectionResult<T> =
  | { ok: true; selection: T; ordered: T[] }
  | { ok: false; error: string };

export type Candidate = ModelIdentity & {
  name?: string;
  reasoning?: boolean;
  maxTokens?: number;
  contextWindow?: number;
};

type VersionSeparators = "dots" | "dots-dashes-underscores";
export type ModelPreferences = {
  providers: ProviderPreferences;
  frontier?: readonly ModelPattern[];
  versionSeparators: VersionSeparators;
  // Code Reviewer follows the full ladder. Oracle and Contrarian promote only the first match.
  rankAllPreferences?: boolean;
};

function parseVersionScore(text: string, separators: VersionSeparators): number {
  const pattern = separators === "dots" ? /\d+(?:\.\d+){0,2}/g : /\d+(?:[._-]\d+)*/g;
  // Remove snapshot dates before splitting on each role's version separators.
  // Four or more digits also cover compact dates, build IDs and token counts.
  const versionText = text
    .replace(/(?:19|20)\d{2}(?:[-_./]\d{1,2}){1,2}(?!\d)/g, " ")
    .replace(/\d{4,}/g, " ")
    .replace(/(?:\d+x)?\d+(?:\.\d+)?\s*(?:[kmbt]|-?bit|tokens?)(?![a-z0-9])/g, " ");
  let best = 0;
  for (const match of versionText.match(pattern) ?? []) {
    const [major = "0", minor = "0", patch = "0"] = match.split(/[._-]/);
    const score = Number(major) * 1_000_000 + Number(minor) * 1_000 + Number(patch);
    if (score > best) best = score;
  }
  return best;
}

function rankModel(model: Candidate, separators: VersionSeparators): number {
  const text = `${model.id} ${model.name ?? ""}`.toLowerCase();
  const has = (regex: RegExp): boolean => regex.test(text);
  let score = 0;

  if (model.reasoning) score += 10_000_000;
  score += parseVersionScore(text, separators) * 1_000;
  score += Math.min(model.maxTokens ?? 0, 200_000);
  score += Math.floor(Math.min(model.contextWindow ?? 0, 1_000_000) / 100);

  if (has(/\bopus\b/)) score += 350_000;
  if (has(/\bpro\b/)) score += 180_000;
  if (has(/\bmax\b/)) score += 60_000;
  if (has(/\bultra\b/)) score += 150_000;
  if (has(/\bsonnet\b/)) score += 120_000;
  if (has(/\bcodex\b|\bcoder\b|\bcode\b/)) score += 40_000;
  if (has(/\breasoning\b|\bthink(?:ing)?\b/)) score += 60_000;

  if (has(/\bhaiku\b/)) score -= 420_000;
  if (has(/\bmini\b/)) score -= 520_000;
  if (has(/\bnano\b/)) score -= 700_000;
  if (has(/\bflash\b/)) score -= 520_000;
  if (has(/\bspark\b/)) score -= 650_000;
  if (has(/\blite\b|\bsmall\b|\bfast\b|\binstant\b/)) score -= 300_000;

  return score;
}

function preferenceMatcher(pattern: ModelPattern) {
  if (typeof pattern === "string") {
    const needle = pattern.toLowerCase();
    return (entry: { text: string }) => entry.text.includes(needle);
  }
  const suffix = pattern.idSuffix.toLowerCase();
  return (entry: { id: string }) => entry.id.endsWith(suffix);
}

function selectPreferred<M extends Candidate>(
  candidates: M[],
  preferences: ModelPreferences,
  provider?: string,
): Set<M> {
  const key = provider?.toLowerCase();
  const lists = key
    ? [Object.hasOwn(preferences.providers, key) ? preferences.providers[key] : []]
    : preferences.frontier
      ? [preferences.frontier, ...Object.values(preferences.providers)]
      : [];
  const entries = candidates.map((model) => ({
    model,
    id: model.id.toLowerCase(),
    text: `${model.id} ${model.name ?? ""}`.toLowerCase(),
  }));
  const matches = new Set<M>();
  for (const patterns of lists) {
    for (const pattern of patterns) {
      const matchesPattern = preferenceMatcher(pattern);
      for (const entry of entries) {
        if (!matchesPattern(entry)) continue;
        matches.add(entry.model);
        if (!preferences.rankAllPreferences || matches.size === candidates.length) return matches;
      }
    }
  }
  return matches;
}

export function orderModels<M extends Candidate>(
  candidates: M[],
  preferences: ModelPreferences,
  provider?: string,
) {
  const matches = selectPreferred(candidates, preferences, provider);
  const preferred = matches.values().next().value;
  const { versionSeparators } = preferences;
  const sorted = candidates
    .filter((model) => !matches.has(model))
    .map((model) => ({ model, score: rankModel(model, versionSeparators) }))
    .sort((a, b) => b.score - a.score)
    .map(({ model }) => model);
  return { preferred, orderedModels: [...matches, ...sorted] };
}

function modelText(model: Candidate): string {
  return `${model.provider} ${model.id} ${model.name ?? ""}`.toLowerCase();
}

function isAnthropicFamily(model: Candidate): boolean {
  return /\b(anthropic|claude|opus|sonnet|haiku|fable)\b/.test(modelText(model));
}

function isOpenAiFamily(model: Candidate): boolean {
  return /\b(openai|codex|chatgpt|gpt[-_. ]?\d|o[1345](?:\b|-|_))\b/.test(modelText(model));
}

// Contrarian uses the first nonempty group. Code Reviewer also tries later groups on failure.
export function reviewCandidateGroups<M extends Candidate>(available: M[], current?: M) {
  const provider = current?.provider;
  const oppositeFamily =
    current && isAnthropicFamily(current)
      ? isOpenAiFamily
      : current && isOpenAiFamily(current)
        ? isAnthropicFamily
        : () => false;
  const same = provider ? available.filter((m) => m.provider === provider) : [];
  const other = provider ? available.filter((m) => m.provider !== provider) : [];
  const otherFamily = (provider ? other : available).filter(oppositeFamily);
  const sameProviderOtherFamily = same.filter(oppositeFamily);
  const reasoning = (model: M) => model.reasoning;

  const groups = [
    { kind: "otherProviderFamilyReasoning", models: otherFamily.filter(reasoning) },
    { kind: "otherProviderFamily", models: otherFamily },
    { kind: "otherProviderReasoning", models: other.filter(reasoning) },
    { kind: "otherProvider", models: other },
    { kind: "sameProviderOtherFamilyReasoning", models: sameProviderOtherFamily.filter(reasoning) },
    { kind: "sameProviderOtherFamily", models: sameProviderOtherFamily },
    { kind: "sameProviderReasoning", models: same.filter(reasoning), provider },
    { kind: "sameProvider", models: same, provider },
    { kind: "allReasoning", models: available.filter(reasoning) },
    { kind: "all", models: available },
  ] as const;
  return groups.filter((group) => group.models.length > 0);
}
