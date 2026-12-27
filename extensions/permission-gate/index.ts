/**
 * Permission Gate Extension
 *
 * Prompts for confirmation before running potentially dangerous bash commands
 * or modifying protected paths via write/edit. Named `powershell` tool calls
 * are rejected as unsupported before their input is inspected.
 * Protected paths include exact .git and node_modules path segments plus
 * secret-bearing .env files (excluding example/template variants).
 */

import * as path from "node:path";
import { MAX_NODE_TIMER_DELAY_SECONDS as MAX_SHELL_TIMEOUT_SECONDS } from "./timer-limits.ts";

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { resolveToCwd, toolPathCandidates } from "./pi-tool-paths.ts";

// Kept for compatibility with consumers that imported it from this module.
export { resolveToCwd };

const dangerousPatterns = [/\bsudo\b/i, /\b(chmod|chown)\b.*777/i];
const protectedPathSegments = new Set([".git", "node_modules"]);
const shellCommandSeparators = new Set([";", "&", "&&", "||", "|", "\n", "(", ")", "{", "}"]);
const safeEnvSuffixes = new Set(["example", "examples", "template", "templates"]);

type GuardDecision = { block: true; reason: string } | undefined;
type ConfirmationContext = {
  hasUI?: boolean;
  signal?: AbortSignal;
  ui?: {
    select(
      prompt: string,
      choices: string[],
      dialogOptions?: { signal?: AbortSignal; blockedKind?: "permission" },
    ): Promise<string | undefined>;
  };
};
type NormalizedPath = {
  original: string;
  segments: string[];
  basename: string;
};
type ShellToken = {
  text: string;
  quote?: '"' | "'";
};

type ShellInput = { command: string; timeout?: number };

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

type PiCheckResult =
  | {
      status: "resolved";
      protectedTarget?: string;
      protectedLegacy?: string;
      protectedFallback?: string;
    }
  | { status: "error" };

/**
 * Resolves rawPath to every absolute candidate Pi (1.11 as-written, or <=1.10
 * legacy forms) might act on, and checks each one lexically. No filesystem access.
 */
function checkPiResolvedPath(
  toolName: "write" | "edit",
  rawPath: string,
  cwd: string,
): PiCheckResult {
  try {
    // Windows accepts non-local file URLs as UNC paths. Check the URL even when
    // only legacy Pi strips @. The URL parser normalizes localhost to an empty host.
    const urlPath = rawPath.startsWith("@") ? rawPath.slice(1) : rawPath;
    if (urlPath.startsWith("file://") && new URL(urlPath).hostname !== "")
      return { status: "error" };

    const { strict, fallbacks } = toolPathCandidates(toolName, rawPath, cwd);
    const [asWritten, ...legacy] = strict;
    const isProtected = (candidate: string) => {
      const normalized = normalizeToolPath(candidate);
      return normalized !== undefined && isProtectedPath(normalized);
    };
    return {
      status: "resolved",
      protectedTarget: isProtected(asWritten) ? asWritten : undefined,
      // Prefer the legacy combination with both @ stripping and space mapping.
      protectedLegacy: legacy.reverse().find(isProtected),
      protectedFallback: fallbacks.find(isProtected),
    };
  } catch {
    return { status: "error" };
  }
}

function normalizeToolPath(rawPath: string): NormalizedPath | undefined {
  const trimmed = rawPath.trim();
  if (!trimmed) return undefined;

  // Keep the older Pi spelling for policy checks only. Pi 1.11+ keeps a literal @.
  const withoutPathSigil = trimmed.startsWith("@") ? trimmed.slice(1) : trimmed;
  if (!withoutPathSigil) return undefined;

  const withPosixSeparators = withoutPathSigil.replace(/\\+/g, "/");
  const normalizedPath = path.posix.normalize(
    withPosixSeparators.startsWith("/")
      ? withPosixSeparators
      : path.posix.join("/", withPosixSeparators),
  );
  const segments = normalizedPath.split("/").filter(Boolean);
  const basename = segments.at(-1) ?? "";

  return {
    original: rawPath,
    segments,
    basename,
  };
}

function isSafeEnvTemplate(basename: string): boolean {
  const normalizedBasename = basename.toLowerCase();
  if (!normalizedBasename.startsWith(".env.")) return false;
  const terminalSuffix = normalizedBasename.split(".").at(-1) ?? "";
  return safeEnvSuffixes.has(terminalSuffix);
}

function isProtectedEnvFile(basename: string): boolean {
  const normalizedBasename = basename.toLowerCase();
  if (normalizedBasename === ".env") return true;
  if (!normalizedBasename.startsWith(".env.")) return false;
  return !isSafeEnvTemplate(normalizedBasename);
}

function isProtectedPath(normalizedPath: NormalizedPath): boolean {
  if (normalizedPath.segments.some((segment) => protectedPathSegments.has(segment.toLowerCase())))
    return true;
  return isProtectedEnvFile(normalizedPath.basename);
}

function findClosingDelimiter(command: string, start: number, delimiter: ")" | "`"): number {
  let quote: '"' | "'" | undefined;
  let escaping = false;
  let depth = delimiter === ")" ? 1 : 0;

  for (let index = start; index < command.length; index += 1) {
    const char = command[index];
    const next = command[index + 1];

    if (escaping) {
      escaping = false;
      continue;
    }

    if (quote) {
      if (char === "\\" && quote === '"') {
        escaping = true;
        continue;
      }
      if (char === quote) {
        quote = undefined;
      }
      continue;
    }

    if (char === "\\") {
      escaping = true;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }

    if (delimiter === ")" && char === "$" && next === "(") {
      depth += 1;
      index += 1;
      continue;
    }

    if (char === delimiter) {
      if (delimiter === ")") {
        depth -= 1;
        if (depth === 0) return index;
        continue;
      }
      return index;
    }
  }

  return -1;
}

function tokenizeShellWords(command: string): ShellToken[] {
  // Intentionally shallow tokenization for reviewable safety checks. This handles
  // simple quoting, command separators, and nested command substitutions, but it does
  // not attempt full shell grammar such as heredocs, arrays, or parameter expansion.
  const tokens: ShellToken[] = [];
  let current = "";
  let currentQuote: '"' | "'" | undefined;
  let escaping = false;

  const flushCurrent = () => {
    // An empty quoted word still occupies an argument and closes the quote.
    if (!current && !currentQuote) return;
    tokens.push({ text: current, quote: currentQuote });
    current = "";
    currentQuote = undefined;
  };

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    const next = command[index + 1];

    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }

    if (currentQuote) {
      if (char === "\\" && currentQuote === '"') {
        escaping = true;
        continue;
      }
      if (char === currentQuote) {
        flushCurrent();
        continue;
      }
      current += char;
      continue;
    }

    if (char === "\\") {
      escaping = true;
      continue;
    }

    if (char === '"' || char === "'") {
      flushCurrent();
      currentQuote = char;
      continue;
    }

    if (char === "$" && next === "(") {
      const closingIndex = findClosingDelimiter(command, index + 2, ")");
      if (closingIndex !== -1) {
        flushCurrent();
        tokens.push({ text: command.slice(index, closingIndex + 1) });
        index = closingIndex;
        continue;
      }
    }

    if (char === "`") {
      const closingIndex = findClosingDelimiter(command, index + 1, "`");
      if (closingIndex !== -1) {
        flushCurrent();
        tokens.push({ text: command.slice(index, closingIndex + 1) });
        index = closingIndex;
        continue;
      }
    }

    if (char === "&" && next === "&") {
      flushCurrent();
      tokens.push({ text: "&&" });
      index += 1;
      continue;
    }

    if (char === "|" && next === "|") {
      flushCurrent();
      tokens.push({ text: "||" });
      index += 1;
      continue;
    }

    if (
      char === ";" ||
      char === "&" ||
      char === "|" ||
      char === "\n" ||
      char === "(" ||
      char === ")" ||
      char === "{" ||
      char === "}"
    ) {
      flushCurrent();
      tokens.push({ text: char });
      continue;
    }

    if (/\s/.test(char)) {
      flushCurrent();
      continue;
    }

    current += char;
  }

  flushCurrent();
  return tokens;
}

function isShellAssignmentToken(token: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=.*/.test(token);
}

function hasDangerousSubstitution(command: string): boolean {
  let quote: '"' | "'" | undefined;
  let escaping = false;

  for (let index = 0; index < command.length; index += 1) {
    const char = command[index];
    const next = command[index + 1];

    if (escaping) {
      escaping = false;
      continue;
    }

    if (quote === "'") {
      if (char === "'") quote = undefined;
      continue;
    }

    if (char === "\\") {
      escaping = true;
      continue;
    }

    if (char === "'") {
      quote = "'";
      continue;
    }

    if (char === '"') {
      quote = quote === '"' ? undefined : '"';
      continue;
    }

    if (char === "$" && next === "(") {
      const closingIndex = findClosingDelimiter(command, index + 2, ")");
      if (closingIndex !== -1 && hasDangerousRecursiveRm(command.slice(index + 2, closingIndex)))
        return true;
      if (closingIndex !== -1) index = closingIndex;
      continue;
    }

    if (char === "`") {
      const closingIndex = findClosingDelimiter(command, index + 1, "`");
      if (closingIndex !== -1 && hasDangerousRecursiveRm(command.slice(index + 1, closingIndex)))
        return true;
      if (closingIndex !== -1) index = closingIndex;
    }
  }

  return false;
}

function basenameToken(token: string): string {
  return path.posix.basename(token);
}

function unwrapLeadingWrappers(
  tokens: ShellToken[],
  startIndex: number,
): { headIndex: number; nonExecuting: boolean; consumed: number } {
  let index = startIndex;

  const consumeOptionValue = (
    inlinePrefix: string,
    separateOptions: string[],
    longOption: string,
  ): boolean => {
    const token = tokens[index]?.text;
    if (!token) return false;
    if (token === longOption || separateOptions.includes(token)) {
      index += 1;
      if (index < tokens.length) index += 1;
      return true;
    }
    if (
      token.startsWith(`${longOption}=`) ||
      (inlinePrefix && token.startsWith(inlinePrefix) && token.length > inlinePrefix.length)
    ) {
      index += 1;
      return true;
    }
    return false;
  };

  const consumeOptionalLongOption = (
    inlinePrefix: string,
    shortOption: string,
    longOption: string,
  ): boolean => {
    const token = tokens[index]?.text;
    if (!token) return false;
    if (token === longOption) {
      index += 1;
      return true;
    }
    if (token === shortOption) {
      index += 1;
      if (index < tokens.length) index += 1;
      return true;
    }
    if (
      token.startsWith(`${longOption}=`) ||
      (token.startsWith(inlinePrefix) && token.length > inlinePrefix.length)
    ) {
      index += 1;
      return true;
    }
    return false;
  };

  while (index < tokens.length && isShellAssignmentToken(tokens[index].text)) index += 1;
  while (tokens[index]?.text === "sudo") index += 1;

  while (index < tokens.length) {
    const current = tokens[index]?.text;
    const currentBase = current ? basenameToken(current) : undefined;
    if (!current) break;

    if (current === "command") {
      index += 1;
      while (index < tokens.length) {
        const option = tokens[index]?.text;
        if (!option?.startsWith("-")) break;
        if (option === "--") {
          index += 1;
          break;
        }
        if (option === "-v" || option === "-V") {
          return { headIndex: tokens.length, nonExecuting: true, consumed: index + 1 - startIndex };
        }
        index += 1;
      }
      continue;
    }

    if (currentBase === "env") {
      index += 1;
      while (index < tokens.length) {
        const option = tokens[index]?.text;
        if (!option) break;
        if (option === "--") {
          index += 1;
          break;
        }
        if (option === "--help" || option === "--version") {
          return { headIndex: tokens.length, nonExecuting: true, consumed: index + 1 - startIndex };
        }
        if (isShellAssignmentToken(option)) {
          index += 1;
          continue;
        }
        if (consumeOptionValue("-u", ["-u"], "--unset")) continue;
        if (consumeOptionValue("-C", ["-C"], "--chdir")) continue;
        if (!option.startsWith("-")) break;
        index += 1;
      }
      continue;
    }

    if (currentBase === "xargs") {
      index += 1;
      while (index < tokens.length) {
        const option = tokens[index]?.text;
        if (!option) break;
        if (option === "--") {
          index += 1;
          break;
        }
        if (option === "--help" || option === "--version") {
          return { headIndex: tokens.length, nonExecuting: true, consumed: index + 1 - startIndex };
        }
        if (consumeOptionValue("-n", ["-n"], "--max-args")) continue;
        if (consumeOptionValue("-P", ["-P"], "--max-procs")) continue;
        if (consumeOptionalLongOption("-I", "-I", "--replace")) continue;
        if (consumeOptionValue("-a", ["-a"], "--arg-file")) continue;
        if (consumeOptionalLongOption("-E", "-E", "--eof")) continue;
        if (consumeOptionValue("-s", ["-s"], "--max-chars")) continue;
        if (consumeOptionValue("-d", ["-d"], "--delimiter")) continue;
        if (consumeOptionalLongOption("-L", "-L", "--max-lines")) continue;
        if (!option.startsWith("-")) break;
        index += 1;
      }
      continue;
    }

    break;
  }

  return { headIndex: index, nonExecuting: false, consumed: index - startIndex };
}

function detectRecursiveForceRm(tokens: ShellToken[], headIndex: number): boolean {
  const commandName = tokens[headIndex];
  if (!commandName || basenameToken(commandName.text) !== "rm") return false;

  let sawRecursive = false;
  let sawForce = false;

  for (let index = headIndex + 1; index < tokens.length; index += 1) {
    const token = tokens[index]?.text;
    if (!token) continue;
    if (token === "--") break;
    if (!token.startsWith("-") || token === "-") continue;
    if (token === "--recursive") sawRecursive = true;
    if (token === "--force") sawForce = true;
    if (/^-[^-]+$/.test(token)) {
      const flags = token.slice(1);
      if (flags.includes("r") || flags.includes("R")) sawRecursive = true;
      if (flags.includes("f")) sawForce = true;
    }
  }

  return sawRecursive && sawForce;
}

function hasDangerousCommandHead(tokens: ShellToken[], headIndex: number): boolean {
  if (detectRecursiveForceRm(tokens, headIndex)) return true;

  const firstToken = tokens[headIndex];
  if (!firstToken) return false;

  if (["sh", "bash", "zsh", "dash", "ksh"].includes(basenameToken(firstToken.text))) {
    for (let index = headIndex + 1; index < tokens.length; index += 1) {
      const token = tokens[index]?.text;
      if (!token) break;
      if (token === "--") break;
      if (token === "-c" || (/^-[A-Za-z]+$/.test(token) && token.includes("c"))) {
        const script = tokens[index + 1]?.text;
        return typeof script === "string" && hasDangerousRecursiveRm(script);
      }
      if (!token.startsWith("-")) break;
    }
  }

  if (firstToken.text === "eval") {
    return (
      headIndex + 1 < tokens.length &&
      hasDangerousRecursiveRm(
        tokens
          .slice(headIndex + 1)
          .map(({ text }) => text)
          .join(" "),
      )
    );
  }

  return false;
}

function hasDangerousCommandSuffix(tokens: ShellToken[]): boolean {
  let index = 0;

  while (index < tokens.length) {
    const unwrapped = unwrapLeadingWrappers(tokens, index);
    if (unwrapped.nonExecuting) return false;
    if (hasDangerousCommandHead(tokens, unwrapped.headIndex)) return true;

    // Check every possible executable head once, while skipping known-wrapper
    // option values so data such as an xargs EOF marker is never treated as a command.
    index += unwrapped.consumed + 1;
  }

  return false;
}

function hasDangerousRecursiveRm(command: string): boolean {
  // Conservative detector: recurse through obvious command-substitution and shell-wrapper
  // surfaces, then inspect argv-like tokens for rm plus recursive+force semantics.
  if (hasDangerousSubstitution(command)) return true;

  const tokens = tokenizeShellWords(command);
  let currentCommand: ShellToken[] = [];
  let findExecCommand: ShellToken[] | undefined;

  const evaluateTokens = (commandTokens: ShellToken[]): boolean =>
    hasDangerousCommandSuffix(commandTokens);

  const resetCurrentCommand = () => {
    currentCommand = [];
  };

  for (const token of tokens) {
    if (findExecCommand) {
      if (token.text === ";" || token.text === "+") {
        if (evaluateTokens(findExecCommand)) return true;
        findExecCommand = undefined;
        resetCurrentCommand();
        continue;
      }
      findExecCommand.push(token);
      continue;
    }

    if (token.text === "-exec" || token.text === "-execdir") {
      findExecCommand = [];
      continue;
    }

    if (shellCommandSeparators.has(token.text)) {
      if (evaluateTokens(currentCommand)) return true;
      resetCurrentCommand();
      continue;
    }

    currentCommand.push(token);
  }

  if (findExecCommand && evaluateTokens(findExecCommand)) return true;
  return evaluateTokens(currentCommand);
}

function validateShellInput(input: unknown): ShellInput | undefined {
  if (!isRecord(input) || typeof input.command !== "string" || input.command.trim() === "")
    return undefined;
  if (
    input.timeout !== undefined &&
    (typeof input.timeout !== "number" ||
      !Number.isFinite(input.timeout) ||
      input.timeout <= 0 ||
      input.timeout > MAX_SHELL_TIMEOUT_SECONDS)
  ) {
    return undefined;
  }
  return input.timeout === undefined
    ? { command: input.command }
    : { command: input.command, timeout: input.timeout };
}

function validateWriteInput(input: unknown): NormalizedPath | undefined {
  if (!isRecord(input)) return undefined;
  if (typeof input.path !== "string" || typeof input.content !== "string") return undefined;
  return normalizeToolPath(input.path);
}

function validateEditInput(input: unknown): NormalizedPath | undefined {
  if (!isRecord(input)) return undefined;
  if (typeof input.path !== "string" || !Array.isArray(input.edits)) return undefined;
  const normalizedPath = normalizeToolPath(input.path);
  if (!normalizedPath) return undefined;

  if (
    input.edits.some(
      (edit) =>
        !isRecord(edit) || typeof edit.oldText !== "string" || typeof edit.newText !== "string",
    )
  ) {
    return undefined;
  }

  return normalizedPath;
}

async function requestConfirmation(
  prompt: string,
  ctx: ConfirmationContext,
): Promise<GuardDecision> {
  if (!ctx.hasUI || !ctx.ui) {
    return { block: true, reason: "Confirmation unavailable (no UI)" };
  }
  if (ctx.signal?.aborted) {
    return { block: true, reason: "Confirmation cancelled" };
  }

  try {
    const choice = await ctx.ui.select(prompt, ["Yes", "No"], {
      signal: ctx.signal,
      blockedKind: "permission",
    });
    if (ctx.signal?.aborted) {
      return { block: true, reason: "Confirmation cancelled" };
    }
    return choice === "Yes" ? undefined : { block: true, reason: "Blocked by user" };
  } catch {
    // A dismissed or failed UI must never turn a confirmation failure into an allow.
    return { block: true, reason: "Confirmation unavailable" };
  }
}

// Keep ordinary paths readable and escape ambiguous whitespace and terminal controls.
function displayToolPath(value: string): string {
  if (/^[\w./@~:%+-]+$/.test(value)) return value;
  return JSON.stringify(value).replace(
    /(?! )[\p{Cc}\p{Cf}\p{Z}]/gu,
    (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`,
  );
}

async function confirmLexicalOrResolvedPath(
  toolName: "write" | "edit",
  normalizedPath: NormalizedPath,
  ctx: ConfirmationContext & { cwd?: string },
): Promise<GuardDecision> {
  const piResult = checkPiResolvedPath(toolName, normalizedPath.original, ctx.cwd ?? process.cwd());
  if (piResult.status === "error") {
    return {
      block: true,
      reason: `Protected path blocked (${toolName} path could not be resolved): ${displayToolPath(normalizedPath.original)}`,
    };
  }

  const lexicalProtected = isProtectedPath(normalizedPath);
  const { protectedTarget, protectedLegacy, protectedFallback } = piResult;
  if (!lexicalProtected && !protectedTarget && !protectedLegacy && !protectedFallback)
    return undefined;

  let displayLabel = displayToolPath(normalizedPath.original);
  if (!lexicalProtected && protectedTarget)
    displayLabel += ` (resolves to ${displayToolPath(protectedTarget)})`;
  if (protectedLegacy)
    displayLabel += ` (legacy Pi resolves to ${displayToolPath(protectedLegacy)})`;
  if (protectedFallback && !protectedTarget && !protectedLegacy)
    displayLabel += ` (possible fallback: ${displayToolPath(protectedFallback)})`;
  if (!ctx.hasUI || !ctx.ui) {
    return {
      block: true,
      reason: `Protected path blocked (${toolName} without UI confirmation): ${displayLabel}`,
    };
  }

  return requestConfirmation(
    `⚠️ Protected path ${toolName} request:\n\n  ${displayLabel}\n\nAllow?`,
    ctx,
  );
}

export default function (pi: ExtensionAPI) {
  pi.on("tool_call", async (event, ctx) => {
    if (event.toolName === "powershell") {
      return { block: true, reason: "Unsupported powershell tool blocked" };
    }

    if (event.toolName === "bash") {
      const input = validateShellInput(event.input);
      if (!input) {
        return { block: true, reason: "Malformed bash command blocked" };
      }
      const { command } = input;

      const isDangerous =
        hasDangerousRecursiveRm(command) ||
        dangerousPatterns.some((pattern) => pattern.test(command));

      if (isDangerous) {
        if (!ctx.hasUI) {
          return { block: true, reason: "Dangerous command blocked (no UI for confirmation)" };
        }

        return requestConfirmation(`⚠️ Dangerous command:\n\n  ${command}\n\nAllow?`, ctx);
      }

      return undefined;
    }

    if (event.toolName === "write" || event.toolName === "edit") {
      const toolName = event.toolName;
      const normalizedPath =
        toolName === "write" ? validateWriteInput(event.input) : validateEditInput(event.input);
      if (!normalizedPath) {
        return { block: true, reason: `Malformed ${toolName} input blocked` };
      }
      return confirmLexicalOrResolvedPath(toolName, normalizedPath, ctx);
    }

    return undefined;
  });
}
