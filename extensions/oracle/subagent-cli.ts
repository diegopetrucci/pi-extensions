// Generated copy of shared/subagent-cli/subagent-cli.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import { getPackageDir } from "@earendil-works/pi-coding-agent";
import type { Usage, TextContent } from "@earendil-works/pi-ai";
import type { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import * as path from "node:path";
import { StringDecoder } from "node:string_decoder";
import type { UsageOptions, UsageStats } from "./cli-usage.ts";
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

export type CliUpdate = { content: TextContent[]; details: CliDetails };
export type CliOutcome =
  | { ok: true; output: string; details: CliDetails }
  | { ok: false; error: string; details: CliDetails; modelUnavailable?: boolean };
export type CliDependencies = { spawnImpl?: typeof spawn };

function getPiInvocation(args: string[]): { command: string; args: string[] } {
  const execName = path.basename(process.execPath).toLowerCase();
  if (/^pi(\.exe)?$/.test(execName) || process.argv[1]?.startsWith("/$bunfs/root/")) {
    return { command: process.execPath, args };
  }

  // In an SDK host argv[1] belongs to the embedding app. Use Pi's installed entry point.
  if (/^(node(?:js)?|bun)(\.exe)?$/.test(execName)) {
    const packageDir = getPackageDir();
    for (const entry of ["dist/bundle/cli.js", "dist/cli.js"]) {
      const cli = path.join(packageDir, entry);
      if (existsSync(cli)) return { command: process.execPath, args: [cli, ...args] };
    }
  }

  return { command: "pi", args };
}

function extractTextFromContent(content: unknown): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (part && typeof part === "object" && (part as { type?: string }).type === "text") {
      const text = (part as { text?: string }).text;
      if (typeof text === "string" && text.trim()) parts.push(text);
    }
  }
  return parts.join("\n\n").trim();
}
export async function runPiChild({
  modelArg,
  tools,
  systemPrompt,
  task,
  cwd,
  signal,
  spawnImpl,
  onProgress,
  onUsage,
}: {
  modelArg: string;
  tools: readonly string[];
  systemPrompt: string;
  task: string;
  cwd: string;
  signal?: AbortSignal;
  spawnImpl: typeof spawn;
  onProgress: (text: string, stderr: string) => void;
  onUsage: (usage: Usage | undefined, options?: UsageOptions) => void;
}) {
  let currentText = "";
  let finalOutput = "";
  let stderr = "";

  let lastStopReason: string | undefined;
  let lastErrorMessage: string | undefined;

  const emit = () => onProgress(currentText || finalOutput, stderr);
  const args = [
    "--mode",
    "json",
    "-p",
    "--no-session",
    "--model",
    modelArg,
    "--tools",
    tools.join(","),
    "--append-system-prompt",
    systemPrompt,
    task,
  ];

  const invocation = getPiInvocation(args);
  let wasAborted = false;

  const exitStatus = await new Promise<number | NodeJS.Signals>((resolve) => {
    const proc = spawnImpl(invocation.command, invocation.args, {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let buffer = "";
    const stdoutDecoder = new StringDecoder("utf8");
    const stderrDecoder = new StringDecoder("utf8");

    const processLine = (line: string) => {
      if (!line.trim()) return;
      let event: any;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }

      if (!event || typeof event !== "object" || Array.isArray(event)) return;

      if (event.type === "message_start" && event.message?.role === "assistant") {
        // A later assistant turn supersedes any earlier tool/intermediate answer.
        // Keep only the current message so a tool-only final turn cannot return stale text.
        currentText = "";
        finalOutput = "";
        lastStopReason = undefined;
        lastErrorMessage = undefined;
        emit();
        return;
      }

      if (event.type === "message_update" && event.assistantMessageEvent?.type === "text_delta") {
        currentText += event.assistantMessageEvent.delta ?? "";
        emit();
        return;
      }

      if (event.type === "message_end" && event.message?.role === "assistant") {
        finalOutput = extractTextFromContent(event.message.content) || currentText;
        currentText = "";

        const stopReason = event.message.stopReason;
        lastStopReason = typeof stopReason === "string" ? stopReason : undefined;
        const errorMessageField = event.message.errorMessage;
        lastErrorMessage = typeof errorMessageField === "string" ? errorMessageField : undefined;

        onUsage(event.message.usage as Usage | undefined, {
          countTurn: true,
          updateContextTokens: true,
        });
        emit();
        return;
      }

      if (event.type === "compaction_end") {
        onUsage(event.result?.usage as Usage | undefined);
      }
    };

    proc.stdout.on("data", (data) => {
      buffer += stdoutDecoder.write(data);
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) processLine(line);
    });

    proc.stderr.on("data", (data) => {
      stderr += stderrDecoder.write(data);
      emit();
    });

    let closed = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let abortListener: (() => void) | undefined;

    const childHasExited = () => proc.exitCode !== null || proc.signalCode !== null;
    const clearEscalation = () => {
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = undefined;
      }
    };
    const cleanup = () => {
      clearEscalation();
      if (signal && abortListener) {
        signal.removeEventListener("abort", abortListener);
        abortListener = undefined;
      }
    };

    proc.on("exit", () => {
      clearEscalation();
    });

    proc.on("close", (code, exitSignal) => {
      closed = true;
      cleanup();
      buffer += stdoutDecoder.end();
      stderr += stderrDecoder.end();
      if (buffer.trim()) processLine(buffer);
      resolve(exitSignal ?? code ?? 1);
    });

    proc.on("error", (error) => {
      cleanup();
      stderr += `${error instanceof Error ? error.message : String(error)}\n`;
      resolve(1);
    });

    if (signal) {
      abortListener = () => {
        wasAborted = true;
        proc.kill("SIGTERM");
        if (closed || childHasExited()) return;
        killTimer = setTimeout(() => {
          if (!closed && !childHasExited()) proc.kill("SIGKILL");
        }, 5000);
      };
      if (signal.aborted) abortListener();
      else signal.addEventListener("abort", abortListener, { once: true });
    }
  });

  return { exitStatus, stderr, wasAborted, lastStopReason, lastErrorMessage, finalOutput };
}

const COLLAPSED_LINE_LIMIT = 8;
export function renderCollapsedText(text: string, lineLimit = COLLAPSED_LINE_LIMIT): string {
  const lines = text.trim().split("\n");
  if (lines.length <= lineLimit) return lines.join("\n");
  return [...lines.slice(0, lineLimit), `... (${lines.length - lineLimit} more lines)`].join("\n");
}
