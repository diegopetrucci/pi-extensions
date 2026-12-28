import { shouldNotify, type NotificationEligibility } from "./notification-eligibility.ts";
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

import { loadConfigLayers } from "./config-layers.ts";
import type { ProjectConfigContext } from "./project-trust.ts";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { automaticBody, automaticTitle } from "./notification-text.ts";

const CONFIG_ENUMS = {
  "terminal.backend": ["auto", "osc777", "osc99", "none"],
  "terminal.tmuxPassthrough": ["auto", "always", "never"],
  "desktop.backend": ["auto", "macos", "linux", "windows-toast", "none"],
  "sound.backend": ["auto", "macos", "linux", "windows-beep", "command", "none"],
} as const;
type TerminalBackend = (typeof CONFIG_ENUMS)["terminal.backend"][number];
type TmuxPassthrough = (typeof CONFIG_ENUMS)["terminal.tmuxPassthrough"][number];
type DesktopBackend = (typeof CONFIG_ENUMS)["desktop.backend"][number];
type SoundBackend = (typeof CONFIG_ENUMS)["sound.backend"][number];

interface NotifyConfig extends NotificationEligibility {
  /** Left out: the session's name, else the project folder's. */
  title?: string;
  /** Left out: the start of the last answer, or how the run ended. */
  body?: string;
  includeLastAssistantMessage: boolean;
  channels: {
    terminal: boolean;
    desktop: boolean;
    bell: boolean;
    sound: boolean;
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
  includeLastAssistantMessage: true,
  channels: {
    terminal: true,
    desktop: true,
    bell: true,
    sound: false,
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

// Title and body have no default, but the validator needs their types.
const CONFIG_FIELDS = { ...DEFAULT_CONFIG, title: "", body: "" };

/** A text for a notification; `automatic` when it comes from the session, not from the config. */
interface NotificationText {
  value: string;
  automatic: boolean;
}

/** Escapes text from the session. Text from the config is the person's own and is sent as written. */
function escapeAutomatic(text: NotificationText, escape: (value: string) => string): string {
  return text.automatic ? escape(text.value) : text.value;
}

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
    const allowed: readonly string[] | undefined = CONFIG_ENUMS[name as keyof typeof CONFIG_ENUMS];
    if (typeof defaultValue === "object") {
      config[field] = validateConfig(value, defaultValue, path, name);
    } else if (typeof value !== typeof defaultValue) {
      console.error(`Warning: Invalid config in ${path}: wrong type for ${name}.`);
    } else if (
      (typeof value === "number" && !Number.isFinite(value)) ||
      (allowed && !allowed.includes(value as string))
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
    return validateConfig(parsed, CONFIG_FIELDS, path) as Partial<NotifyConfig>;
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

function loadConfig(ctx: ProjectConfigContext): NotifyConfig {
  return loadConfigLayers(ctx, "notify.json", "cwd", DEFAULT_CONFIG, readConfigFile, mergeConfig);
}

/** PowerShell also ends a single-quoted string at a typographic single quote. */
function powershellString(value: string): string {
  return `'${value.replace(/['\u2018-\u201b]/g, "$&$&")}'`;
}

function windowsToastScript(title: string, body: string): string {
  const type = "Windows.UI.Notifications";
  const mgr = `[${type}.ToastNotificationManager, ${type}, ContentType = WindowsRuntime]`;
  const template = `[${type}.ToastTemplateType]::ToastText02`;
  const toast = `[${type}.ToastNotification]::new($xml)`;
  return [
    `${mgr} > $null`,
    `$xml = [${type}.ToastNotificationManager]::GetTemplateContent(${template})`,
    `$text = $xml.GetElementsByTagName('text')`,
    `$text[0].AppendChild($xml.CreateTextNode(${powershellString(title)})) > $null`,
    `$text[1].AppendChild($xml.CreateTextNode(${powershellString(body)})) > $null`,
    // The notifier's name is an app ID. Windows keeps settings for each, so it must not vary.
    `[${type}.ToastNotificationManager]::CreateToastNotifier('Pi').Show(${toast})`,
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
  title: NotificationText,
  body: NotificationText,
  backend: Exclude<TerminalBackend, "auto">,
  wrap: boolean,
): void {
  if (backend === "osc99") {
    notifyOSC99(title.value, body.value, wrap);
    return;
  }
  if (backend === "osc777") {
    // OSC 777 separates its fields with ";" and has no way to escape one.
    const escape = (value: string) => value.replaceAll(";", ",");
    notifyOSC777(escapeAutomatic(title, escape), escapeAutomatic(body, escape), wrap);
  }
}

/** notify-send expands backslash escapes in the body, and notification servers read markup in it. */
function escapeNotifySendBody(value: string): string {
  return value
    .replaceAll("\\", "\\\\")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function sendDesktopNotification(
  title: NotificationText,
  body: NotificationText,
  backend: Exclude<DesktopBackend, "auto">,
): Promise<boolean> {
  if (backend === "windows-toast") {
    return runCommand("powershell.exe", [
      "-NoProfile",
      "-Command",
      windowsToastScript(title.value, body.value),
    ]);
  }
  if (backend === "macos") {
    return runCommand("osascript", [
      "-e",
      `display notification ${JSON.stringify(body.value)} with title ${JSON.stringify(title.value)}`,
    ]);
  }
  if (backend === "linux") {
    return runCommand("notify-send", [
      "--",
      title.value,
      escapeAutomatic(body, escapeNotifySendBody),
    ]);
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
  pi.on("agent_settled", async (event, ctx) => {
    const config = loadConfig(ctx);
    if (!shouldNotify(config, ctx.hasUI)) return;

    const title: NotificationText = {
      value: config.title ?? automaticTitle(ctx.cwd, ctx.sessionManager),
      automatic: config.title === undefined,
    };
    const body: NotificationText = {
      value:
        config.body ??
        automaticBody(ctx.sessionManager, {
          aborted: event.aborted,
          includeAnswer: config.includeLastAssistantMessage,
        }),
      automatic: config.body === undefined,
    };
    const tasks: Array<Promise<unknown>> = [];

    if (config.channels.terminal) {
      sendTerminalNotification(
        title,
        body,
        detectTerminalBackend(config),
        shouldWrapForTmux(config),
      );
    }

    if (config.channels.desktop) {
      tasks.push(sendDesktopNotification(title, body, detectDesktopBackend(config)));
    }

    if (config.channels.bell) {
      ringBell();
    }

    if (config.channels.sound) {
      tasks.push(playSound(config, detectSoundBackend(config)));
    }

    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }
  });
}
