// Generated copy of shared/subagent-cli/cli-role.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import { registerCliPreferences, notifyCommand } from "./cli-preferences.ts";
import { cliAttempts, formatDuration, formatUsage } from "./cli-attempts.ts";
import { formatExpandHint } from "./expand-hint.ts";
import { classifyAssistantStop } from "./subagent-completion.ts";
import type { CliSelection, CliDetails, CliUiRun, CliUpdate, CliOutcome } from "./cli-attempts.ts";
import type { CliDependencies } from "./subagent-cli.ts";
import { renderCollapsedText, runPiChild } from "./subagent-cli.ts";
import {
  isTransientErrorMessage,
  isUnavailableAfterRetries as isModelAvailabilityError,
} from "./model-errors.ts";
import {
  type ModelSelectionContext as SelectionContext,
  isModelInScope,
  findAvailableModel,
  modelKey,
} from "./model-scope.ts";
import { createEmptyUsage, addUsageStats } from "./cli-usage.ts";
import { type Candidate, type SelectionResult } from "./model-ranking.ts";
import {
  type ThinkingLevel,
  type ThinkingModel,
  THINKING_LEVELS,
  resolveThinking,
  selectionThinking,
  appendThinkingLevelClampReason,
} from "./subagent-thinking.ts";
import { spawn } from "node:child_process";

import {
  getMarkdownTheme,
  type ExtensionAPI,
  type ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Spacer, Text } from "@earendil-works/pi-tui";
import { Type, type Static, type TUnsafe } from "typebox";
import { cliReadTools } from "./subagent-mcp.ts";

// Local helper: pi-ai 1.5 StringEnum no longer returns a TypeBox schema, which breaks Static inference.
function StringEnum<const T extends readonly string[]>(
  values: T,
  options: { description?: string; default?: T[number] } = {},
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({
    type: "string",
    enum: [...values],
    ...(options.description !== undefined && { description: options.description }),
    ...(options.default !== undefined && { default: options.default }),
  });
}

type PiModel = Candidate & ThinkingModel;
type ModelSelectionContext = SelectionContext<PiModel>;

type RoleOptions = {
  label: "Oracle" | "Contrarian";
  systemPrompt: string;
  description: string;
  promptSnippet: string;
  promptGuidelines: string[];
  modelDescription: string;
  thinkingDescription: string;
  defaultThinking: ThinkingLevel;
  getConfigPath: () => string;
  resolveThinkingLevel: (
    model: PiModel | undefined,
    override: ThinkingLevel | undefined,
  ) => ReturnType<typeof resolveThinking>;
  selectModel: (
    ctx: ModelSelectionContext,
    override?: ThinkingLevel,
  ) => Promise<SelectionResult<CliSelection>>;
};
export function createCliRole(options: RoleOptions) {
  const {
    label,
    systemPrompt,
    description,
    promptSnippet,
    promptGuidelines,
    modelDescription,
    thinkingDescription,
    defaultThinking,
    getConfigPath,
    resolveThinkingLevel,
    selectModel,
  } = options;
  const role = label.toLowerCase();
  const paramsSchema = Type.Object({
    task: Type.String({
      description: `Question or task for the ${role}. Include enough context for a stand-alone review or analysis.`,
    }),
    includeBash: Type.Optional(
      Type.Boolean({
        description:
          "Allow non-mutating bash inspection in addition to read/grep/find/ls. Default: false.",
        default: false,
      }),
    ),
    model: Type.Optional(
      Type.String({
        description: modelDescription,
      }),
    ),
    thinkingLevel: Type.Optional(
      StringEnum(THINKING_LEVELS, {
        description: thinkingDescription,
      }),
    ),
    cwd: Type.Optional(
      Type.String({ description: `Optional working directory for the ${role} subprocess.` }),
    ),
  });

  function formatModelError(
    stopReason: "error" | "aborted",
    errorMessage: string | undefined,
  ): string {
    const trimmed = errorMessage?.trim();
    if (stopReason === "aborted") {
      return trimmed ? `${label} model turn aborted: ${trimmed}` : `${label} model turn aborted.`;
    }
    if (!trimmed) return `${label} model error (no detail provided by provider).`;
    const base = `${label} model error: ${trimmed}`;
    return isTransientErrorMessage(trimmed) ? `${base} (transient; retry may succeed)` : base;
  }

  function shorten(text: string, max: number): string {
    const singleLine = text.replace(/\s+/g, " ").trim();
    if (singleLine.length <= max) return singleLine;
    return `${singleLine.slice(0, Math.max(1, max - 3))}...`;
  }

  function toSelection(
    model: PiModel,
    thinkingLevelOverride: ThinkingLevel | undefined,
    reason: string,
  ): CliSelection {
    const thinking = resolveThinkingLevel(model, thinkingLevelOverride);
    return {
      modelRef: `${model.provider}/${model.id}`,
      provider: model.provider,
      modelId: model.id,
      modelName: model.name,
      ...selectionThinking(thinking),
      autoSelected: true,
      selectionReason: appendThinkingLevelClampReason(reason, thinking),
    };
  }

  function buildSessionFallbackSelection(
    ctx: ModelSelectionContext,
    thinkingLevelOverride: ThinkingLevel | undefined,
  ): CliSelection | undefined {
    const model = ctx.model;
    if (!model || !isModelInScope(ctx, model)) return undefined;
    return toSelection(
      model,
      thinkingLevelOverride,
      `Used the current session model ${model.provider}/${model.id} as a final fallback.`,
    );
  }

  function updateUi(ctx: ExtensionContext, activeRuns: Map<string, CliUiRun>): void {
    if (!ctx.hasUI) return;
    const theme = ctx.ui.theme;
    if (activeRuns.size === 0) {
      ctx.ui.setStatus(role, undefined);
      ctx.ui.setWidget(role, undefined);
      return;
    }

    const runs = [...activeRuns.values()].sort((a, b) => b.startedAt - a.startedAt);
    const primary = runs[0];
    const activeCount = runs.length;
    const modelText = primary.selection?.modelId ?? "selecting…";
    const thinkingText =
      primary.selection?.thinkingLevel && primary.selection.thinkingLevel !== "off"
        ? ` ${primary.selection.thinkingLevel}`
        : "";
    const elapsed = formatDuration(Date.now() - primary.startedAt);
    const mode = primary.includeBash ? "read-only+bash" : "read-only";
    const status =
      theme.fg("accent", `🔮 ${role}`) +
      theme.fg("dim", ` ${modelText}${thinkingText} · ${mode} · ${elapsed}`) +
      (activeCount > 1 ? theme.fg("warning", ` · ${activeCount} active`) : "");
    ctx.ui.setStatus(role, status);

    const lines = [
      `🔮 ${label} ${activeCount > 1 ? `(${activeCount} active)` : ""}`.trim(),
      `${primary.selection?.modelRef ?? "selecting model…"} · ${mode} · ${elapsed}`,
      `task: ${shorten(primary.task, 110)}`,
    ];
    if (primary.preview && primary.preview.trim())
      lines.push(`preview: ${shorten(primary.preview, 110)}`);
    ctx.ui.setWidget(role, lines, { placement: "belowEditor" });
  }

  async function runAttempt(
    selection: CliSelection,
    params: Pick<Static<typeof paramsSchema>, "task" | "includeBash" | "cwd">,
    signal: AbortSignal | undefined,
    onUpdate: ((result: CliUpdate) => void) | undefined,
    defaultCwd: string,
    spawnImpl: typeof spawn = spawn,
    startedAt = Date.now(),
  ): Promise<CliOutcome> {
    const cwd = params.cwd ?? defaultCwd;
    const includeBash = params.includeBash ?? false;
    const tools = cliReadTools(includeBash);
    const usage = createEmptyUsage();
    const details: CliDetails = {
      ...selection,
      includeBash,
      usage,
      stderr: "",
      exitCode: 0,
      durationMs: 0,
      cwd,
    };

    const onProgress = (text: string, stderr: string) => {
      details.stderr = stderr;
      details.durationMs = Date.now() - startedAt;
      onUpdate?.({
        content: [{ type: "text", text: text || `Consulting ${role}...` }],
        details,
      });
    };

    const { exitStatus, stderr, wasAborted, lastStopReason, lastErrorMessage, finalOutput } =
      await runPiChild({
        modelArg: selection.modelRef,
        thinkingLevel: selection.thinkingLevel,
        tools,
        systemPrompt,
        task: params.task,
        cwd,
        signal,
        spawnImpl,
        onProgress,
        onUsage: (source, options) => addUsageStats(usage, source, options),
      });
    details.stderr = stderr.trim();
    details.exitCode = typeof exitStatus === "number" ? exitStatus : 1;
    details.durationMs = Date.now() - startedAt;

    if (wasAborted) {
      if (details.exitCode === 0) details.exitCode = 1;
      return { ok: false, error: `${label} was aborted.`, details };
    }

    if (typeof exitStatus === "string") {
      return { ok: false, error: `${label} subprocess terminated by ${exitStatus}.`, details };
    }

    // The pi subprocess in `--mode json` does not promote an errored assistant
    // turn to a non-zero exit code or stderr; the error is only carried on the
    // streamed assistant message via stopReason/errorMessage. Surface that here
    // so callers can distinguish transient provider errors from a genuinely
    // empty response.
    const stop = classifyAssistantStop(lastStopReason);
    if (stop.kind === "failed") {
      if (details.exitCode === 0) details.exitCode = 1;
      return {
        ok: false,
        error: formatModelError(stop.stopReason, lastErrorMessage),
        modelUnavailable: stop.stopReason === "error" && isModelAvailabilityError(lastErrorMessage),
        details,
      };
    }

    if (stop.kind === "incomplete") {
      if (details.exitCode === 0) details.exitCode = 1;
      return {
        ok: false,
        error: exitStatus !== 0 && details.stderr ? details.stderr : `${label} ${stop.reason}.`,
        details,
      };
    }

    if (exitStatus !== 0) {
      return {
        ok: false,
        error: details.stderr || finalOutput || `${label} subprocess failed.`,
        details,
      };
    }

    if (!finalOutput.trim()) {
      details.exitCode = 1;
      return {
        ok: false,
        error: details.stderr || `${label} finished without returning any text.`,
        details,
      };
    }

    return {
      ok: true,
      output: finalOutput.trim(),
      details,
    };
  }

  function register(pi: ExtensionAPI, deps: CliDependencies = {}) {
    const spawnImpl = deps.spawnImpl ?? spawn;
    const activeRuns = new Map<string, CliUiRun>();
    const settings = registerCliPreferences(pi, label, getConfigPath, (ctx) => {
      activeRuns.clear();
      updateUi(ctx, activeRuns);
    });

    pi.registerCommand(`${role}-model`, {
      description: `Show which model the ${role} would use right now`,
      handler: async (_args, ctx) => {
        if (settings.error) return notifyCommand(ctx, settings.error, "error");
        const preferences = settings.current;

        if (preferences.model) {
          const matched = await findAvailableModel(ctx, preferences.model);
          const thinking = resolveThinkingLevel(matched, preferences.thinkingLevel);
          const modelRef = matched ? `${matched.provider}/${matched.id}` : preferences.model;
          const suffix = matched
            ? appendThinkingLevelClampReason(
                `Configured default ${role} model is active.`,
                thinking,
              )
            : `Configured default ${role} model is active, but it was not matched against the authenticated model list.`;
          notifyCommand(ctx, `${label}: ${modelRef} (${thinking.effective}) — ${suffix}`);
          return;
        }
        const selectionResult = await selectModel(ctx, preferences.thinkingLevel);
        if (!selectionResult.ok) {
          notifyCommand(ctx, selectionResult.error, "error");
          return;
        }

        const { selection } = selectionResult;
        const message = `${label}: ${selection.modelRef} (${selection.thinkingLevel}) — ${selection.selectionReason}`;
        notifyCommand(ctx, message);
      },
    });

    pi.on("tool_result", async (event) => {
      if (event.toolName !== role) return undefined;
      const details = event.details as CliDetails | undefined;
      if ((details?.exitCode ?? 0) === 0) return undefined;
      return { isError: true };
    });

    pi.registerTool({
      name: role,
      label,
      description,
      promptSnippet,
      promptGuidelines,
      parameters: paramsSchema,

      async execute(toolCallId, params, signal, onUpdate, ctx) {
        const rawTask = params.task;
        const task = typeof rawTask === "string" ? rawTask.trim() : "";
        if (!task) throw new Error("Invalid parameters: expected task to be a non-empty string.");

        const { configuredModel, configuredThinkingLevel, explicitModel } = await settings.resolve(
          params,
          ctx,
        );
        const uiRun: CliUiRun = {
          task,
          includeBash: params.includeBash ?? false,
          startedAt: Date.now(),
        };
        activeRuns.set(toolCallId, uiRun);
        try {
          updateUi(ctx, activeRuns);
          const { pushAttempt, finalizeResult, run } = cliAttempts<CliSelection, CliDetails>(
            modelKey,
          );

          if (configuredModel) {
            const modelRef = configuredModel;
            const matched = await findAvailableModel(ctx, modelRef);
            const provider =
              matched?.provider ??
              (modelRef.includes("/")
                ? modelRef.split("/")[0]
                : (ctx.model?.provider ?? "unknown"));
            const modelId =
              matched?.id ??
              (modelRef.includes("/") ? modelRef.split("/").slice(1).join("/") : modelRef);
            const thinking = resolveThinkingLevel(matched, configuredThinkingLevel);
            const usedToolOverride = !!explicitModel.model;
            const selectionReason = matched
              ? appendThinkingLevelClampReason(
                  usedToolOverride
                    ? "Used the explicit model override provided in the tool call."
                    : `Used the configured default ${role} model.`,
                  thinking,
                )
              : usedToolOverride
                ? "Used the explicit model override provided in the tool call. The model was not matched against the authenticated model list, so the reasoning level fallback was applied."
                : `Used the configured default ${role} model. The model was not matched against the authenticated model list, so the reasoning level fallback was applied.`;
            pushAttempt({
              modelRef: matched ? `${matched.provider}/${matched.id}` : modelRef,
              provider,
              modelId,
              modelName: matched?.name,
              ...selectionThinking(thinking),
              autoSelected: false,
              selectionReason,
            });
          } else {
            const selectionResult = await selectModel(ctx, configuredThinkingLevel);
            if (!selectionResult.ok) {
              return finalizeResult({
                content: [{ type: "text", text: selectionResult.error }],
                details: {
                  modelRef: "",
                  provider: ctx.model?.provider ?? "unknown",
                  modelId: "",
                  modelName: undefined,
                  thinkingLevel: configuredThinkingLevel ?? defaultThinking,
                  autoSelected: true,
                  selectionReason: selectionResult.error,
                  includeBash: params.includeBash ?? false,
                  usage: createEmptyUsage(),
                  stderr: "",
                  exitCode: 1,
                  durationMs: 0,
                  cwd: params.cwd ?? ctx.cwd,
                },
              });
            }
            for (const candidate of selectionResult.ordered) pushAttempt(candidate);
          }

          pushAttempt(buildSessionFallbackSelection(ctx, configuredThinkingLevel));

          const handleUpdate = (partial: CliUpdate) => {
            uiRun.preview = partial.content[0]?.text ?? uiRun.preview;
            updateUi(ctx, activeRuns);
            onUpdate?.(partial);
          };

          return await run(signal, (attempt) => {
            uiRun.selection = attempt;
            updateUi(ctx, activeRuns);
            return runAttempt(
              attempt,
              { ...params, task },
              signal,
              handleUpdate,
              ctx.cwd,
              spawnImpl,
              uiRun.startedAt,
            );
          });
        } finally {
          activeRuns.delete(toolCallId);
          updateUi(ctx, activeRuns);
        }
      },

      renderCall(args, theme) {
        const rawTask =
          typeof args.task === "string" && args.task ? args.task : "Waiting for task…";
        const task = rawTask.length > 90 ? `${rawTask.slice(0, 90)}...` : rawTask;
        const mode = args.includeBash ? "read-only+bash" : "read-only";
        const override = args.model ? ` ${theme.fg("muted", `[${args.model}]`)}` : "";
        const thinking = args.thinkingLevel
          ? ` ${theme.fg("warning", `(${args.thinkingLevel})`)}`
          : "";
        return new Text(
          `${theme.fg("toolTitle", theme.bold(`${role} `))}${theme.fg("accent", mode)}${override}${thinking}\n  ${theme.fg("dim", task)}`,
          0,
          0,
        );
      },

      renderResult(result, { expanded, isPartial }, theme, context) {
        const details = result.details as CliDetails | undefined;
        const body = result.content[0]?.type === "text" ? result.content[0].text : "(no output)";
        if (!details) return new Text(body, 0, 0);

        const isError = !isPartial && (details.exitCode ?? 0) !== 0;
        const icon = isPartial
          ? theme.fg("warning", "⏳")
          : isError
            ? theme.fg("error", "✗")
            : theme.fg("success", "✓");
        const header = `${icon} ${theme.fg("toolTitle", theme.bold(`${role} `))}${theme.fg("accent", details.modelRef || "(auto)")}`;
        const subheader = [
          details.thinkingLevel !== "off" ? details.thinkingLevel : undefined,
          details.includeBash ? "read-only+bash" : "read-only",
          formatDuration(details.durationMs),
        ]
          .filter(Boolean)
          .join(" · ");
        const usage = formatUsage(details.usage);

        if (!expanded) {
          let text = header;
          if (subheader) text += `\n${theme.fg("dim", subheader)}`;
          text += `\n\n${theme.fg("toolOutput", renderCollapsedText(body))}`;
          if (usage) text += `\n\n${theme.fg("dim", usage)}`;
          if (isError && details.stderr)
            text += `\n${theme.fg("error", renderCollapsedText(details.stderr, 4))}`;
          text += `\n${formatExpandHint(theme, context)}`;
          return new Text(text, 0, 0);
        }

        const container = new Container();
        container.addChild(new Text(header, 0, 0));
        if (subheader) container.addChild(new Text(theme.fg("dim", subheader), 0, 0));
        container.addChild(new Spacer(1));
        container.addChild(new Text(theme.fg("muted", "Selection"), 0, 0));
        container.addChild(new Text(theme.fg("dim", details.selectionReason), 0, 0));
        container.addChild(new Spacer(1));
        container.addChild(new Text(theme.fg("muted", "Output"), 0, 0));
        container.addChild(new Markdown(body.trim(), 0, 0, getMarkdownTheme()));
        if (usage) {
          container.addChild(new Spacer(1));
          container.addChild(new Text(theme.fg("muted", "Usage"), 0, 0));
          container.addChild(new Text(theme.fg("dim", usage), 0, 0));
        }
        if (details.stderr) {
          container.addChild(new Spacer(1));
          container.addChild(new Text(theme.fg("muted", "stderr"), 0, 0));
          container.addChild(
            new Text(
              isError ? theme.fg("error", details.stderr) : theme.fg("dim", details.stderr),
              0,
              0,
            ),
          );
        }
        return container;
      },
    });
  }

  return { register, runAttempt, buildSessionFallbackSelection, toSelection };
}
