/**
 * Pi Notify Extension
 *
 * Sends notifications when Pi agent is done and waiting for input.
 * Supports multiple channels:
 * - terminal notifications: OSC 777 and OSC 99, wrapped for tmux when needed
 * - desktop notifications: macOS Notification Center, Linux notify-send, Windows toast
 * - terminal bell
 * - sound playback
 *
 * Config files (project overrides global):
 * - ~/<pi-config-dir>/agent/extensions/notify.json
 * - <cwd>/<pi-config-dir>/notify.json, when the project is trusted
 */

import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";

type TerminalBackend = "auto" | "osc777" | "osc99" | "none";
type TmuxPassthrough = "auto" | "always" | "never";
type DesktopBackend = "auto" | "macos" | "linux" | "windows-toast" | "none";
type SoundBackend = "auto" | "macos" | "linux" | "windows-beep" | "command" | "none";

type ProjectConfigContext = {
  cwd: string;
  isProjectTrusted?: () => boolean;
};

interface NotificationChannels {
  terminal: boolean;
  desktop: boolean;
  bell: boolean;
  sound: boolean;
}

interface NotifyConfig {
  enabled: boolean;
  onlyWhenInteractive: boolean;
  title: string;
  body: string;
  channels: NotificationChannels;
  permissionPrompt: {
    enabled: boolean;
    title: string;
    body: string;
    channels: NotificationChannels;
  };
  terminal: {
    backend: TerminalBackend;
    tmuxPassthrough: TmuxPassthrough;
  };
  desktop: {
    backend: DesktopBackend;
  };
  sound: {
    backend: SoundBackend;
    name: string;
    linuxSoundId: string;
    frequencyHz: number;
    durationMs: number;
    command: string;
  };
}

const DEFAULT_CONFIG: NotifyConfig = {
  enabled: true,
  onlyWhenInteractive: true,
  title: "Pi",
  body: "Ready for input",
  channels: {
    terminal: true,
    desktop: true,
    bell: true,
    sound: false,
  },
  permissionPrompt: {
    enabled: false,
    title: "Pi permission request",
    body: "{surface}: {value}",
    channels: { terminal: false, desktop: true, bell: false, sound: true },
  },
  terminal: {
    backend: "auto",
    tmuxPassthrough: "auto",
  },
  desktop: {
    backend: "auto",
  },
  sound: {
    backend: "auto",
    name: "Glass",
    linuxSoundId: "complete",
    frequencyHz: 1000,
    durationMs: 250,
    command: "",
  },
};

const CONFIG_ENUMS: Record<string, readonly string[]> = {
  "terminal.backend": ["auto", "osc777", "osc99", "none"],
  "terminal.tmuxPassthrough": ["auto", "always", "never"],
  "desktop.backend": ["auto", "macos", "linux", "windows-toast", "none"],
  "sound.backend": ["auto", "macos", "linux", "windows-beep", "command", "none"],
};

function validateConfig(
  parsed: unknown,
  defaults: object,
  path: string,
  prefix = "",
): Record<string, unknown> {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    console.error(
      `Warning: Invalid config in ${path}: expected an object${prefix ? ` for ${prefix}` : ""}.`,
    );
    return {};
  }

  const fields = parsed as Record<string, unknown>;
  const config: Record<string, unknown> = {};
  for (const [field, defaultValue] of Object.entries(defaults)) {
    if (!Object.hasOwn(fields, field)) continue;
    const value = fields[field];
    const name = prefix ? `${prefix}.${field}` : field;
    if (typeof defaultValue === "object") {
      config[field] = validateConfig(value, defaultValue, path, name);
    } else if (typeof value !== typeof defaultValue) {
      console.error(`Warning: Invalid config in ${path}: wrong type for ${name}.`);
    } else if (
      (typeof value === "number" && !Number.isFinite(value)) ||
      (CONFIG_ENUMS[name] && !CONFIG_ENUMS[name].includes(value as string))
    ) {
      console.error(`Warning: Invalid config in ${path}: invalid value for ${name}.`);
    } else {
      config[field] = value;
    }
  }
  return config;
}

function readConfigFile(path: string): Partial<NotifyConfig> {
  if (!existsSync(path)) return {};

  try {
    const parsed: unknown = JSON.parse(readFileSync(path, "utf-8"));
    return validateConfig(parsed, DEFAULT_CONFIG, path) as Partial<NotifyConfig>;
  } catch (error) {
    console.error(`Warning: Could not parse ${path}: ${error}`);
    return {};
  }
}

function mergeConfig(base: NotifyConfig, overrides: Partial<NotifyConfig>): NotifyConfig {
  return {
    ...base,
    ...overrides,
    channels: {
      ...base.channels,
      ...overrides.channels,
    },
    permissionPrompt: {
      ...base.permissionPrompt,
      ...overrides.permissionPrompt,
      channels: {
        ...base.permissionPrompt.channels,
        ...overrides.permissionPrompt?.channels,
      },
    },
    terminal: {
      ...base.terminal,
      ...overrides.terminal,
    },
    desktop: {
      ...base.desktop,
      ...overrides.desktop,
    },
    sound: {
      ...base.sound,
      ...overrides.sound,
    },
  };
}

function canReadProjectConfig(ctx: ProjectConfigContext): boolean {
  return typeof ctx.isProjectTrusted === "function" && ctx.isProjectTrusted();
}

function loadConfig(ctx: ProjectConfigContext): NotifyConfig {
  const globalConfig = readConfigFile(join(getAgentDir(), "extensions", "notify.json"));
  const projectConfig = canReadProjectConfig(ctx)
    ? readConfigFile(join(ctx.cwd, CONFIG_DIR_NAME, "notify.json"))
    : {};
  return mergeConfig(mergeConfig(DEFAULT_CONFIG, globalConfig), projectConfig);
}

function powershellString(value: string): string {
  // PowerShell also recognizes typographic single quotes as string delimiters.
  return `'${value.replace(/['‘’‚‛]/g, "$&$&")}'`;
}

function windowsToastScript(title: string, body: string): string {
  const type = "Windows.UI.Notifications";
  const mgr = `[${type}.ToastNotificationManager, ${type}, ContentType = WindowsRuntime]`;
  const template = `[${type}.ToastTemplateType]::ToastText01`;
  const toast = `[${type}.ToastNotification]::new($xml)`;
  return [
    `${mgr} > $null`,
    `$xml = [${type}.ToastNotificationManager]::GetTemplateContent(${template})`,
    `$xml.GetElementsByTagName('text')[0].AppendChild($xml.CreateTextNode(${powershellString(body)})) > $null`,
    `[${type}.ToastNotificationManager]::CreateToastNotifier(${powershellString(title)}).Show(${toast})`,
  ].join("; ");
}

/** tmux drops unrecognized OSC, so wrap in DCS passthrough with doubled ESC. */
function wrapForTmux(sequence: string): string {
  return `\x1bPtmux;${sequence.replaceAll("\x1b", "\x1b\x1b")}\x1b\\`;
}

function shouldWrapForTmux(config: NotifyConfig): boolean {
  if (config.terminal.tmuxPassthrough === "never") return false;
  if (config.terminal.tmuxPassthrough === "always") return true;
  return Boolean(process.env.TMUX);
}

function writeTerminalSequence(sequence: string, wrap: boolean): void {
  process.stdout.write(wrap ? wrapForTmux(sequence) : sequence);
}

function notifyOSC777(title: string, body: string, wrap: boolean): void {
  writeTerminalSequence(`\x1b]777;notify;${title};${body}\x07`, wrap);
}

function notifyOSC99(title: string, body: string, wrap: boolean): void {
  // Kitty (>=0.36) treats a reused identifier as an update to the existing notification,
  // which can suppress popups, so each notification needs a globally unique id. (Missing d=1
  // was not the cause; a per-process counter would collide across restarts/sessions.)
  const id = randomUUID();
  writeTerminalSequence(`\x1b]99;i=${id}:d=0;${title}\x1b\\`, wrap);
  writeTerminalSequence(`\x1b]99;i=${id}:d=1:p=body;${body}\x1b\\`, wrap);
}

function ringBell(): void {
  process.stdout.write("\x07");
}

function runCommand(command: string, args: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(command, args, { timeout: 10_000 }, (error) => resolve(!error));
  });
}

function runShellCommand(command: string): Promise<boolean> {
  if (process.platform === "win32") {
    return runCommand("cmd.exe", ["/d", "/s", "/c", command]);
  }

  return runCommand(process.env.SHELL || "/bin/sh", ["-lc", command]);
}

function detectTerminalBackend(config: NotifyConfig): Exclude<TerminalBackend, "auto"> {
  if (config.terminal.backend !== "auto") return config.terminal.backend;
  if (process.env.KITTY_WINDOW_ID) return "osc99";
  return "osc777";
}

function detectDesktopBackend(config: NotifyConfig): Exclude<DesktopBackend, "auto"> {
  if (config.desktop.backend !== "auto") return config.desktop.backend;
  if (process.env.WT_SESSION || process.env.WSL_DISTRO_NAME) return "windows-toast";
  if (process.platform === "darwin") return "macos";
  if (process.platform === "linux") return "linux";
  if (process.platform === "win32") return "windows-toast";
  return "none";
}

function detectSoundBackend(config: NotifyConfig): Exclude<SoundBackend, "auto"> {
  if (config.sound.backend !== "auto") return config.sound.backend;
  if (process.env.WT_SESSION || process.platform === "win32" || process.env.WSL_DISTRO_NAME)
    return "windows-beep";
  if (process.platform === "darwin") return "macos";
  if (process.platform === "linux") return "linux";
  return "none";
}

function sendTerminalNotification(
  title: string,
  body: string,
  backend: Exclude<TerminalBackend, "auto">,
  wrap: boolean,
): void {
  if (backend === "osc99") {
    notifyOSC99(title, body, wrap);
    return;
  }
  if (backend === "osc777") {
    notifyOSC777(title, body, wrap);
  }
}

function appleScriptString(value: string): string {
  return JSON.stringify(value);
}

function sendDesktopNotification(
  title: string,
  body: string,
  backend: Exclude<DesktopBackend, "auto">,
): Promise<boolean> {
  if (backend === "windows-toast") {
    return runCommand("powershell.exe", [
      "-NoProfile",
      "-Command",
      windowsToastScript(title, body),
    ]);
  }
  if (backend === "macos") {
    return runCommand("osascript", [
      "-e",
      `display notification ${appleScriptString(body)} with title ${appleScriptString(title)}`,
    ]);
  }
  if (backend === "linux") {
    return runCommand("notify-send", ["--app-name=Pi", "--", title, body]);
  }
  return Promise.resolve(false);
}

async function playSound(
  config: NotifyConfig,
  backend: Exclude<SoundBackend, "auto">,
): Promise<boolean> {
  if (backend === "command") {
    if (!config.sound.command.trim()) return false;
    return runShellCommand(config.sound.command);
  }

  if (backend === "windows-beep") {
    return runCommand("powershell.exe", [
      "-NoProfile",
      "-Command",
      `[console]::beep(${config.sound.frequencyHz}, ${config.sound.durationMs})`,
    ]);
  }

  if (backend === "macos") {
    return runCommand("afplay", [`/System/Library/Sounds/${config.sound.name}.aiff`]);
  }

  if (backend === "linux") {
    const soundId = config.sound.linuxSoundId;
    const viaCanberra = await runCommand("canberra-gtk-play", ["-i", soundId]);
    if (viaCanberra) return true;
    return runCommand("paplay", [`/usr/share/sounds/freedesktop/stereo/${soundId}.oga`]);
  }

  return false;
}

export default function notifyExtension(pi: ExtensionAPI) {
  let currentCtx: ExtensionContext | undefined;
  const captureCtx = (_event: unknown, ctx: ExtensionContext) => {
    currentCtx = ctx;
  };
  pi.on("session_start", captureCtx);
  pi.on("before_agent_start", captureCtx);

  pi.on("agent_settled", async (_event, ctx) => {
    currentCtx = ctx;
    const config = loadConfig(ctx);
    if (!config.enabled || (config.onlyWhenInteractive && !ctx.hasUI)) return;
    await deliverNotification(ctx, config, config.title, config.body, config.channels);
  });

  // pi-sandbox uses ctx.ui.select() rather than broadcasting a permission event.
  // Match the escalation header without sending the command, path, or reason.
  pi.on("ui_prompt_start", async (event, ctx) => {
    if (event.kind !== "select" || !event.title || !ctx.hasUI) return;
    const header = event.title.split("\n", 1)[0];
    const match =
      /^Sandbox escalation: allow this (command|operation) under "(workspace-write|danger-full-access)"\?$/.exec(
        header,
      );
    if (!match) return;
    await handlePermissionPrompt(
      { surface: "sandbox", value: `${match[1]} under "${match[2]}"` },
      ctx,
    );
  });

  // This broadcast is only emitted when pi-permission-system is installed.
  pi.events.on("permissions:ui_prompt", (raw) => {
    if (currentCtx) void handlePermissionPrompt(raw, currentCtx);
  });
}

async function handlePermissionPrompt(raw: unknown, ctx: ExtensionContext): Promise<void> {
  const config = loadConfig(ctx);
  const prompt = config.permissionPrompt;
  if (!config.enabled || !prompt.enabled || (config.onlyWhenInteractive && !ctx.hasUI)) return;

  const event = (raw ?? {}) as {
    surface?: unknown;
    value?: unknown;
    request?: { matchedPattern?: unknown } | null;
  };
  const stringOrEmpty = (value: unknown) => (typeof value === "string" ? value : "");
  const vars: Record<string, string> = {
    surface: stringOrEmpty(event.surface),
    value: stringOrEmpty(event.value),
    pattern: stringOrEmpty(event.request?.matchedPattern),
  };
  const render = (template: string) =>
    template.replace(/\{(\w+)\}/g, (match, key: string) =>
      Object.hasOwn(vars, key) ? vars[key] : match,
    );

  await deliverNotification(
    ctx,
    config,
    render(prompt.title),
    render(prompt.body),
    prompt.channels,
  );
}

function stripControls(value: string): string {
  return value.replace(/[\x00-\x1f\x7f-\x9f]/g, "");
}

async function deliverNotification(
  ctx: ExtensionContext,
  config: NotifyConfig,
  title: string,
  body: string,
  channels: NotificationChannels,
): Promise<void> {
  // Keep the new text safe for both subprocess arguments and terminal sequences.
  const name = stripControls(ctx.sessionManager.getSessionName() ?? "").trim();
  const suffix = name ? ` — ${name}` : "";
  const tasks: Array<Promise<unknown>> = [];

  if (channels.terminal) {
    const backend = detectTerminalBackend(config);
    // A semicolon in the suffix would start the OSC 777 body field early.
    const terminalSuffix = backend === "osc777" ? suffix.replaceAll(";", "；") : suffix;
    sendTerminalNotification(
      stripControls(title) + terminalSuffix,
      stripControls(body),
      backend,
      shouldWrapForTmux(config),
    );
  }
  if (channels.desktop) {
    tasks.push(sendDesktopNotification(title + suffix, body, detectDesktopBackend(config)));
  }
  if (channels.bell) ringBell();
  if (channels.sound) tasks.push(playSound(config, detectSoundBackend(config)));
  if (tasks.length > 0) await Promise.allSettled(tasks);
}
