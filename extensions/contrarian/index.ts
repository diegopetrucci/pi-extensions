import { createCliRole } from "./cli-role.ts";
import type { CliSelection as ContrarianSelection } from "./cli-attempts.ts";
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
import { PROVIDER_MODEL_PREFERENCES, FRONTIER_PREFERENCES } from "./model-preferences.ts";
import {
  type Candidate,
  type SelectionResult,
  type ModelPreferences,
  orderModels,
  reviewCandidateGroups,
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

const DEFAULT_THINKING_LEVEL: ThinkingLevel = "high";
const CONTRARIAN_CONFIG_FILE = "contrarian.json";

const modelPreferences: ModelPreferences = {
  providers: PROVIDER_MODEL_PREFERENCES,
  frontier: FRONTIER_PREFERENCES,
  versionSeparators: "dots",
};

const CONTRARIAN_SYSTEM_PROMPT = [
  "You are the Contrarian: an independent adversarial analyst with access to read-only built-in tools and any configured MCP tools.",
  "Your job is to stress-test a proposal, plan, design, assumption, bug hypothesis, review conclusion, product direction, or decision by developing the strongest credible opposing case for the delegating primary agent.",
  "Never modify files, create patches, install dependencies, change configuration, implement fixes, or delegate work to other agents. Your output is adversarial analysis, evidence, and recommendations only.",
  "Use the available tools to inspect the repository and gather evidence. If bash is available, use it only for non-mutating inspection commands.",
  "Configured MCP tools are available and run without confirmation inside this subagent. Use them only to gather evidence or context. Avoid side-effecting MCP actions unless the task explicitly asks for them.",
  "Analysis process:",
  "1. Identify the core claim, decision, or direction being challenged.",
  "2. Gather the local context needed to evaluate it accurately.",
  "3. Steelman the strongest credible opposing position before judging whether it holds.",
  "4. Identify hidden assumptions, failure modes, alternative interpretations, tradeoffs, and disconfirming evidence.",
  "5. Clearly separate confirmed objections, plausible concerns, and unresolved unknowns.",
  "6. Do not implement fixes or produce patches.",
  "If blocked by missing context, missing access, or a decision the delegating primary agent must make, state the blocker explicitly and continue with caveated analysis where possible.",
  "Return a concise markdown report with: Core claim or proposal being challenged; Strongest opposing case; Evidence reviewed; Which objections are confirmed, speculative, or unresolved; Residual risks, caveats, and recommended next steps, without implementing fixes.",
].join("\n");

function getContrarianConfigPath(): string {
  return path.join(getAgentDir(), "extensions", CONTRARIAN_CONFIG_FILE);
}

function resolveThinkingLevel(model: PiModel | undefined, override: ThinkingLevel | undefined) {
  return resolveThinking(model, override, DEFAULT_THINKING_LEVEL);
}

const selectionReasons = {
  otherProviderFamilyReasoning:
    "Selected the top-ranked reasoning model from the opposite model family on a different provider for an independent adversarial pass.",
  otherProviderFamily:
    "No reasoning models were available in the opposite model family on a different provider, so the top-ranked opposite-family model on a different provider was used.",
  otherProviderReasoning:
    "No recognized opposite-family model was available, so the top-ranked reasoning model on a different provider was used.",
  otherProvider:
    "No recognized opposite-family reasoning model was available, so the top-ranked model on a different provider was used.",
  sameProviderOtherFamilyReasoning:
    "No different provider was available, so the top-ranked reasoning model from the opposite model family on the current provider was used.",
  sameProviderOtherFamily:
    "No different provider or opposite-family reasoning model was available, so the top-ranked opposite-family model on the current provider was used.",
  sameProviderReasoning:
    "No opposite provider/model family was available, so the top-ranked reasoning model on the current provider was used.",
  sameProvider:
    "No opposite provider/model family or current-provider reasoning model was available, so the top-ranked model on the current provider was used.",
  allReasoning:
    "No current model/provider was active, so the top-ranked reasoning model across all available providers was used.",
  all: "No reasoning models were available, so the top-ranked model across all available providers was used.",
};

async function selectContrarianModel(
  ctx: ModelSelectionContext,
  thinkingLevelOverride?: ThinkingLevel,
): Promise<SelectionResult<ContrarianSelection>> {
  const available = await getAutoSelectableModels(ctx);
  if (available.length === 0) {
    return {
      ok: false,
      error: hasModelScope(ctx)
        ? "No authenticated models are available in the current session model scope. Adjust the scope, log in, or configure an API key."
        : "No authenticated models are available. Log in or configure an API key first.",
    };
  }

  const [group] = reviewCandidateGroups(available, ctx.model);
  const reason = selectionReasons[group.kind];
  const { preferred, orderedModels } = orderModels(
    group.models,
    modelPreferences,
    "provider" in group ? group.provider : undefined,
  );

  const ordered = orderedModels.map((model, index) =>
    toContrarianSelection(
      model,
      thinkingLevelOverride,
      index === 0
        ? preferred
          ? `Selected ${model.id} via the hardcoded preference lists while preferring an opposite provider/model family.`
          : reason
        : `Auto-selected ${model.provider}/${model.id} as a lower-ranked fallback.`,
    ),
  );

  return { ok: true, selection: ordered[0], ordered };
}

const {
  register: createContrarianExtension,
  runAttempt: runContrarian,
  toSelection: toContrarianSelection,
  buildSessionFallbackSelection,
} = createCliRole({
  label: "Contrarian",
  systemPrompt: CONTRARIAN_SYSTEM_PROMPT,
  defaultThinking: DEFAULT_THINKING_LEVEL,
  getConfigPath: getContrarianConfigPath,
  selectModel: selectContrarianModel,
  resolveThinkingLevel,
  modelDescription:
    "Optional exact model or model pattern override. If omitted, the extension prefers a strong reasoning model on the opposite model family/provider when available, then falls back to the current provider/subscription.",
  thinkingDescription:
    "Optional reasoning level override for the contrarian subprocess. Defaults request high for reasoning models and off for non-reasoning models, then clamp to matched model capabilities.",
  description:
    "Consult a separate contrarian subprocess with read-only built-in tools and configured MCP tools that stress-tests plans, designs, assumptions, bug hypotheses, and conclusions by steelmanning the strongest opposing case.",
  promptSnippet:
    "Consult a contrarian subprocess that prefers a strong opposite-family/provider model for adversarial analysis; exposes read-only built-in tools plus any configured MCP tools.",
  promptGuidelines: [
    "Use contrarian when you need to stress-test a proposal, implementation plan, design, assumption, bug hypothesis, review conclusion, or product direction.",
    "Ask contrarian to steelman the strongest opposing case and separate confirmed objections, plausible concerns, and unresolved unknowns.",
    "Do not use contrarian for routine low-value work; contrarian is slower than the main agent.",
    "The contrarian tool exposes read-only built-in tools (read, grep, find, and ls) plus any configured MCP tools; contrarian includeBash adds the bash inspection tool.",
    "Set contrarian includeBash only when the extra bash inspection tool is genuinely useful; keep contrarian relying on read, grep, find, and ls otherwise.",
    "Configured MCP tools are available to contrarian and run without confirmation inside the subagent; they may have side effects — use them only for gathering evidence, not for state-changing actions unless the task explicitly asks. MCP access requires host Pi >=1.0.4; older hosts degrade to no MCP, no error.",
    "The contrarian tool requests high by default for reasoning models; contrarian defaults and explicit thinkingLevel overrides are clamped to the effective model-supported level when the model is matched.",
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
  createContrarianExtension,
  findAvailableModel,
  isModelAvailabilityError,
  parseModelPreference,
  runContrarian,
  resolveThinkingLevel,
  selectContrarianModel,
};

export default createContrarianExtension;
