import { createCliRole } from "./cli-role.ts";
import type { CliSelection as OracleSelection } from "./cli-attempts.ts";
import { isUnavailableAfterRetries as isModelAvailabilityError } from "./model-errors.ts";
import {
  type ModelSelectionContext as SelectionContext,
  hasModelScope,
  getAutoSelectableModels,
  findAvailableModel,
} from "./model-scope.ts";
import {
  createEmptyUsage,
  mergeUsageStats,
  usageStatsToToolUsage,
  addUsageStats,
} from "./cli-usage.ts";
import { PROVIDER_MODEL_PREFERENCES } from "./model-preferences.ts";
import {
  type Candidate,
  type SelectionResult,
  type ModelPreferences,
  orderModels,
} from "./model-ranking.ts";
import {
  type ThinkingLevel,
  type ThinkingModel,
  parseModelPreference,
  resolveThinking,
} from "./subagent-thinking.ts";
import * as path from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { SUBAGENT_MCP_TOOLS } from "./subagent-mcp.ts";
type PiModel = Candidate & ThinkingModel;
type ModelSelectionContext = SelectionContext<PiModel>;

const DEFAULT_THINKING_LEVEL: ThinkingLevel = "xhigh";
const ORACLE_CONFIG_FILE = "oracle.json";

const modelPreferences: ModelPreferences = {
  providers: PROVIDER_MODEL_PREFERENCES,
  versionSeparators: "dots",
};

const ORACLE_SYSTEM_PROMPT = [
  "You are Oracle, a high-reasoning coding assistant with access to read-only built-in tools and any configured MCP tools.",
  "Your job is analysis, debugging, planning, review, and second opinions.",
  "Use the available tools to inspect the repository and gather evidence.",
  "Never claim to have changed files or run mutating actions.",
  "If bash is available, use it only for non-mutating inspection commands.",
  "Configured MCP tools are available and run without confirmation inside this subagent. Use them only to gather evidence or context. Avoid side-effecting MCP actions unless the task explicitly asks for them.",
  "Be concrete. Reference file paths, symbols, commands, and risks when helpful.",
  "Prefer short sections and finish with a concise 'Bottom line' summary.",
].join("\n");

function getOracleConfigPath(): string {
  return path.join(getAgentDir(), "extensions", ORACLE_CONFIG_FILE);
}

function isGptSolModel(model: PiModel | undefined): boolean {
  if (!model) return false;
  return /\bgpt-(?:5\.6|6|6\.1)-sol(?:[:-]batch)?(?:\s|$)/i.test(`${model.id} ${model.name ?? ""}`);
}

function resolveThinkingLevel(model: PiModel | undefined, override: ThinkingLevel | undefined) {
  return resolveThinking(model, override, isGptSolModel(model) ? "high" : DEFAULT_THINKING_LEVEL);
}

async function selectOracleModel(
  ctx: ModelSelectionContext,
  thinkingLevelOverride?: ThinkingLevel,
): Promise<SelectionResult<OracleSelection>> {
  const available = await getAutoSelectableModels(ctx);
  if (available.length === 0) {
    return {
      ok: false,
      error: hasModelScope(ctx)
        ? "No authenticated models are available in the current session model scope. Adjust the scope, log in, or configure an API key."
        : "No authenticated models are available. Log in or configure an API key first.",
    };
  }

  const currentProvider = ctx.model?.provider;
  const sameProvider = currentProvider
    ? available.filter((model) => model.provider === currentProvider)
    : [];
  const sameProviderReasoning = sameProvider.filter((model) => model.reasoning);
  const allReasoning = available.filter((model) => model.reasoning);

  let candidates = sameProviderReasoning;
  let reason = "Selected the top-ranked reasoning model on the current provider.";
  let providerForPreferences = currentProvider;

  if (candidates.length === 0 && sameProvider.length > 0) {
    candidates = sameProvider;
    reason =
      "The current provider has no reasoning models available, so the top-ranked model on that provider was used.";
  } else if (candidates.length === 0 && allReasoning.length > 0) {
    candidates = allReasoning;
    providerForPreferences = undefined;
    const explanation = currentProvider
      ? `The current provider ${currentProvider} had no eligible models${hasModelScope(ctx) ? " in the session scope" : ""}`
      : "No current model/provider was active";
    reason = `${explanation}, so the top-ranked reasoning model across all available providers was used.`;
  } else if (candidates.length === 0) {
    candidates = available;
    providerForPreferences = undefined;
    reason =
      "No reasoning models were available, so the top-ranked model across all available providers was used.";
  }

  const { preferred, orderedModels } = orderModels(
    candidates,
    modelPreferences,
    providerForPreferences,
  );

  const ordered = orderedModels.map((model, index) =>
    toOracleSelection(
      model,
      thinkingLevelOverride,
      index === 0
        ? preferred
          ? `Selected ${model.id} via the hardcoded preference list for ${model.provider}.`
          : reason
        : `Auto-selected ${model.provider}/${model.id} as a lower-ranked fallback.`,
    ),
  );

  return { ok: true, selection: ordered[0], ordered };
}

const {
  register: createOracleExtension,
  runAttempt: runOracle,
  toSelection: toOracleSelection,
  buildSessionFallbackSelection,
} = createCliRole({
  label: "Oracle",
  systemPrompt: ORACLE_SYSTEM_PROMPT,
  defaultThinking: DEFAULT_THINKING_LEVEL,
  getConfigPath: getOracleConfigPath,
  selectModel: selectOracleModel,
  resolveThinkingLevel,
  modelDescription:
    "Optional exact model or model pattern override. If omitted, the extension picks the strongest reasoning model on the current provider/subscription.",
  thinkingDescription:
    "Optional reasoning level override for the oracle subprocess. Defaults request xhigh for reasoning models (base GPT-5.6/6/6.1 Sol models request high instead) and off for non-reasoning models, then clamp to matched model capabilities.",
  description:
    "Consult a separate oracle subprocess with read-only built-in tools and configured MCP tools for deep analysis, code review, debugging, planning, and second opinions.",
  promptSnippet:
    "Consult an oracle subprocess that auto-selects the strongest reasoning model on the current provider/subscription; exposes read-only built-in tools plus any configured MCP tools.",
  promptGuidelines: [
    "Use oracle sparingly when you want a second opinion, deeper analysis, code review, debugging help, or a higher-reasoning pass.",
    "Do not use oracle for routine low-value work; oracle is slower than the main agent.",
    "The oracle tool exposes read-only built-in tools (read, grep, find, and ls) plus any configured MCP tools; oracle includeBash adds the bash inspection tool.",
    "Set oracle includeBash only when the extra bash inspection tool is genuinely useful; keep oracle relying on read, grep, find, and ls otherwise.",
    "Configured MCP tools are available to oracle and run without confirmation inside the subagent; they may have side effects — use them only for gathering evidence, not for state-changing actions unless the task explicitly asks. MCP access requires host Pi >=1.0.4; older hosts degrade to no MCP, no error.",
    "The oracle tool requests xhigh by default for reasoning models (base GPT-5.6/6/6.1 Sol models request high instead); oracle defaults and explicit thinkingLevel overrides are clamped to the effective model-supported level when the model is matched.",
  ],
});
export const __test__ = {
  modelPreferences,
  SUBAGENT_MCP_TOOLS,
  addUsageStats,
  createEmptyUsage,
  mergeUsageStats,
  usageStatsToToolUsage,
  buildSessionFallbackSelection,
  createOracleExtension,
  findAvailableModel,
  isModelAvailabilityError,
  parseModelPreference,
  runOracle,
  resolveThinkingLevel,
  selectOracleModel,
};

export default createOracleExtension;
