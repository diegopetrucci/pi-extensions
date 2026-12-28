// Generated copy of shared/subagent-thinking/cli-preferences.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  type ThinkingLevel,
  THINKING_LEVELS,
  parseModelPreference,
  parseThinkingLevel,
  readModelDefaults,
  serializeModelDefaults,
  unsavedPreferenceWarning,
} from "./subagent-thinking.ts";

interface Preferences {
  model?: string;
  thinkingLevel?: ThinkingLevel;
}

async function readPreferences(configPath: string): Promise<Preferences> {
  try {
    const raw = await fs.readFile(configPath, "utf8");
    const parsed = JSON.parse(raw) as {
      model?: unknown;
      defaultModel?: unknown;
      thinkingLevel?: unknown;
      defaultThinkingLevel?: unknown;
    };
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Expected a JSON object.");
    }
    for (const key of ["model", "defaultModel"] as const) {
      if (parsed[key] !== undefined && !parseModelPreference(parsed[key]).model)
        throw new Error(`Invalid ${key}.`);
    }
    for (const key of ["thinkingLevel", "defaultThinkingLevel"] as const) {
      if (parsed[key] !== undefined && !parseThinkingLevel(parsed[key]))
        throw new Error(`Invalid ${key}.`);
    }
    return {
      ...readModelDefaults(parsed),
    };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

async function writePreferences(configPath: string, preferences: Preferences): Promise<void> {
  const config = {
    ...serializeModelDefaults(preferences),
  };
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

export function notifyCommand(ctx: any, message: string, kind = "info"): void {
  if (ctx.hasUI && ctx.ui) ctx.ui.notify(message, kind);
  else if (kind === "error") console.error(message);
  else console.log(message);
}

export function registerCliPreferences(
  pi: ExtensionAPI,
  label: "Oracle" | "Contrarian",
  getConfigPath: () => string,
  resetUi: (ctx: ExtensionContext) => void,
) {
  const role = label.toLowerCase();
  function describe(settings: Preferences): string {
    const model = settings.model ?? "auto";
    const thinkingLevel = settings.thinkingLevel ?? "auto";
    return `${label} defaults: model=${model}, thinkingLevel=${thinkingLevel}. Config: ${getConfigPath()}`;
  }

  let preferences: Preferences = {};
  let preferenceError: string | undefined;
  let processOnly = false;

  pi.on("session_start", async (_event, ctx) => {
    preferenceError = undefined;
    processOnly = false;
    try {
      preferences = await readPreferences(getConfigPath());
    } catch (error) {
      const detail =
        error instanceof SyntaxError
          ? "Invalid JSON."
          : error instanceof Error
            ? error.message
            : String(error);
      const message = `Could not read ${label} preferences at ${getConfigPath()}: ${detail} Fix the configuration and reload.`;
      // A non-directory parent means no file can exist. Keep process-only settings usable.
      processOnly = (error as NodeJS.ErrnoException).code === "ENOTDIR";
      if (processOnly) preferences = {};
      else preferenceError = message;
      notifyCommand(ctx, message, "error");
    }
    resetUi(ctx);
  });

  pi.registerCommand(role, {
    description: `Configure ${label} default model and thinking level for future ${role} tool calls`,
    getArgumentCompletions: (prefix) => {
      // Pi replaces the entire argument prefix, including the action and trailing space.
      const [action, query, extra] = prefix.trimStart().toLowerCase().split(/\s+/);
      if (extra !== undefined) return null;
      let values: readonly string[];
      if (query === undefined) values = ["status", "model", "thinking", "clear"];
      else if (action === "thinking") values = ["auto", ...THINKING_LEVELS];
      else if (action === "clear") values = ["all", "model", "thinking"];
      else if (action === "model") values = ["auto"];
      else return null;

      const matches = values.filter((value) => value.startsWith(query ?? action));
      return matches.length > 0
        ? matches.map((label) => ({
            label,
            value: query === undefined ? label : `${action} ${label}`,
          }))
        : null;
    },
    handler: async (args, ctx) => {
      if (preferenceError) return notifyCommand(ctx, preferenceError, "error");
      const raw = args.trim();
      const tokens = raw ? raw.split(/\s+/) : [];
      const [command = "status", ...rest] = tokens;
      const action = command.toLowerCase();
      const configPath = getConfigPath();

      const save = async (next: Preferences): Promise<string | undefined> => {
        preferences = next;
        if (processOnly)
          return `Preference changed for this process, but could not save ${configPath}. Fix the configuration directory and reload.`;
        try {
          await writePreferences(configPath, preferences);
          return undefined;
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return unsavedPreferenceWarning(configPath, message);
        }
      };

      if (action === "status" || action === "show") {
        notifyCommand(ctx, describe(preferences));
        return;
      }

      if (action === "model") {
        const model = rest.join(" ").trim();
        const normalizedModelAction = model.toLowerCase();
        if (!model) {
          notifyCommand(ctx, `Usage: /${role} model <provider/model|auto>`, "warning");
          return;
        }
        if (
          normalizedModelAction === "auto" ||
          normalizedModelAction === "clear" ||
          normalizedModelAction === "default"
        ) {
          const warning = await save({ ...preferences, model: undefined });
          notifyCommand(
            ctx,
            `${label} default model cleared; future ${role} calls will auto-select. ${warning ?? describe(preferences)}`,
            warning ? "warning" : "info",
          );
          return;
        }
        const parsedModel = parseModelPreference(model);
        const next = {
          ...preferences,
          model: parsedModel.model,
          thinkingLevel: parsedModel.thinkingLevel ?? preferences.thinkingLevel,
        };
        const warning = await save(next);
        notifyCommand(
          ctx,
          `${label} default model set to ${parsedModel.model}. ${warning ?? describe(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      if (action === "thinking" || action === "think" || action === "thinking-level") {
        const value = rest[0]?.trim().toLowerCase();
        if (!value) {
          notifyCommand(
            ctx,
            `Usage: /${role} thinking ${THINKING_LEVELS.join(" | ")} | auto`,
            "warning",
          );
          return;
        }
        if (value === "auto" || value === "clear" || value === "default") {
          const warning = await save({ ...preferences, thinkingLevel: undefined });
          notifyCommand(
            ctx,
            `${label} default thinking level cleared; future ${role} calls will use built-in defaults. ${warning ?? describe(preferences)}`,
            warning ? "warning" : "info",
          );
          return;
        }
        const thinkingLevel = parseThinkingLevel(value);
        if (!thinkingLevel) {
          notifyCommand(
            ctx,
            `Usage: /${role} thinking ${THINKING_LEVELS.join(" | ")} | auto`,
            "warning",
          );
          return;
        }
        const warning = await save({ ...preferences, thinkingLevel });
        notifyCommand(
          ctx,
          `${label} default thinking level set to ${thinkingLevel}. ${warning ?? describe(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      if (action === "clear" || action === "reset") {
        const target = rest[0]?.trim().toLowerCase() || "all";
        let next: Preferences;
        if (target === "all") next = {};
        else if (target === "model") next = { ...preferences, model: undefined };
        else if (target === "thinking" || target === "thinking-level")
          next = { ...preferences, thinkingLevel: undefined };
        else {
          notifyCommand(ctx, `Usage: /${role} clear [all|model|thinking]`, "warning");
          return;
        }
        const warning = await save(next);
        notifyCommand(
          ctx,
          `${label} defaults cleared (${target}). ${warning ?? describe(preferences)}`,
          warning ? "warning" : "info",
        );
        return;
      }

      notifyCommand(
        ctx,
        `Usage: /${role} status | model <provider/model|auto> | thinking <${THINKING_LEVELS.join("|")}|auto> | clear [all|model|thinking]`,
        "warning",
      );
    },
  });

  return {
    get error() {
      return preferenceError;
    },
    get current() {
      return preferences;
    },
    resolve(params: Preferences) {
      if (preferenceError) throw new Error(preferenceError);
      const explicitModel = parseModelPreference(params.model);
      const defaultModel = parseModelPreference(preferences.model);
      const configuredModel = explicitModel.model ?? defaultModel.model;
      const configuredThinkingLevel =
        params.thinkingLevel ??
        explicitModel.thinkingLevel ??
        preferences.thinkingLevel ??
        defaultModel.thinkingLevel;
      return { explicitModel, configuredModel, configuredThinkingLevel };
    },
  };
}
