// Generated copy of shared/pi-tool-paths/pi-tool-paths.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/**
 * Policy-free path helpers shared by path-handling extensions (Node builtins only).
 *
 * Pi 1.11.0 tools take paths as written: no leading-`@` strip, no Unicode-space mapping.
 * read/edit/ls/grep/find additionally try `readCandidates` spelling variants; `write` uses
 * resolveToCwd only. Pi <=1.10 stripped a leading `@`, mapped Unicode spaces to ASCII, and
 * `read` tried macOS variants of the whole resolved absolute path. Packages accept any Pi
 * version, so guards must fail closed across both.
 *
 * Per-tool rules (`toolPathCandidates`):
 * - strict: resolveToCwd(raw) + legacyResolutions(raw). Some Pi version uses these
 *   unconditionally.
 * - fallbacks: for read/edit/ls/grep/find, readCandidates(raw); for `read` only, also the Pi
 *   <=1.10 legacyReadVariants of each legacy resolution. Deduped, excluding anything in strict.
 *   `write` has no fallbacks.
 *
 * Caller policy for fallbacks (Pi only uses a fallback when it exists): a fallback lexically
 * inside the checkout is checked strictly (resolveThroughSymlinks, regardless of existence).
 * One lexically outside counts only if lstat finds it, and then its resolved target must be
 * inside. Variants can rewrite the checkout's own name (`Bob's repo`), so unconditional
 * checking would block ordinary absolute paths. A race needs write access outside the
 * checkout, which is accepted.
 *
 * Errors from resolution (non-local file host, encoded `/`) propagate so callers fail closed.
 */
import { readlink, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type PiPathToolName = "read" | "write" | "edit" | "ls" | "grep" | "find";

function normalizeWindowsShellPath(filePath: string): string {
  if (!filePath.startsWith("/") || filePath.startsWith("//") || filePath.includes("\\"))
    return filePath;
  const match = filePath.match(/^\/(?:mnt\/|cygdrive\/)?([a-z])(?:\/(.*))?$/i);
  if (!match) return filePath;
  const suffix = match[2]?.replaceAll("/", "\\");
  return `${match[1]!.toUpperCase()}:\\${suffix ?? ""}`;
}

function normalizePath(input: string): string {
  let normalized = input;
  if (process.platform === "win32") normalized = normalizeWindowsShellPath(normalized);
  const home = homedir();
  if (normalized === "~") return home;
  if (normalized.startsWith("~/") || (process.platform === "win32" && normalized.startsWith("~\\")))
    return path.join(home, normalized.slice(2));
  if (/^file:\/\//.test(normalized)) return fileURLToPath(normalized);
  return normalized;
}

/** Exact mirror of Pi 1.11.0 resolveToCwd. */
export function resolveToCwd(raw: string, cwd: string): string {
  const normalized = normalizePath(raw);
  const base = normalizePath(cwd);
  return path.isAbsolute(normalized) ? path.resolve(normalized) : path.resolve(base, normalized);
}

const UNICODE_SPACES = /[\u00A0\u2000-\u200A\u202F\u205F\u3000]/g;
const NARROW_NO_BREAK_SPACE = "\u202F";

function variants(filePath: string): string[] {
  const decomposed = filePath.normalize("NFD");
  return [
    filePath,
    filePath.replace(/ (AM|PM)\./gi, `${NARROW_NO_BREAK_SPACE}$1.`),
    decomposed,
    filePath.replace(/'/g, "\u2019"),
    decomposed.replace(/'/g, "\u2019"),
  ];
}

function forms(p: string): string[] {
  return [...variants(p), ...variants(p.replace(UNICODE_SPACES, " "))];
}

function urlForms(href: string): string[] {
  let url: URL;
  let names: string[][];
  try {
    url = new URL(href);
    names = url.pathname.split("/").map((name) => forms(decodeURIComponent(name)));
  } catch {
    return [];
  }
  const changed = new Set<string>();
  for (let form = 1; form < names[0]!.length; form++) {
    if (names.every((name) => name[form] === name[0])) continue;
    const varied = new URL(url);
    varied.pathname = names
      .map((name) => encodeURIComponent(name[form]!).replace(/%3A/gi, ":"))
      .join("/");
    changed.add(varied.href);
  }
  return [...changed];
}

function spellings(raw: string): string[] {
  return raw.startsWith("file://") ? [raw, ...urlForms(raw)] : forms(raw);
}

/** Exact mirror of Pi 1.11.0 readCandidates: absolute paths in Pi's order, deduped, as-written first. */
export function readCandidates(raw: string, cwd: string): string[] {
  const seen = new Set<string>();
  for (const spelling of spellings(raw)) seen.add(resolveToCwd(spelling, cwd));
  return [...seen];
}

/** Pi <=1.10 resolutions: {strip leading `@`} x {map Unicode spaces to ASCII}, deduped. */
export function legacyResolutions(raw: string, cwd: string): string[] {
  const out = new Set<string>();
  for (const stripAt of [false, true]) {
    for (const mapSpaces of [false, true]) {
      let s = raw;
      if (stripAt && s.startsWith("@")) s = s.slice(1);
      if (mapSpaces) s = s.replace(UNICODE_SPACES, " ");
      out.add(resolveToCwd(s, cwd));
    }
  }
  return [...out];
}

/** Pi <=1.10 `read` fallbacks of a resolved absolute path, excluding the input itself. */
export function legacyReadVariants(absPath: string): string[] {
  const nfd = absPath.normalize("NFD");
  const all = [
    absPath.replace(/ (AM|PM)\./gi, `${NARROW_NO_BREAK_SPACE}$1.`),
    nfd,
    absPath.replace(/'/g, "\u2019"),
    nfd.replace(/'/g, "\u2019"),
  ];
  return [...new Set(all.filter((v) => v !== absPath))];
}

const READ_CANDIDATE_TOOLS = new Set(["read", "edit", "ls", "grep", "find"]);

export function toolPathCandidates(
  toolName: string,
  raw: string,
  cwd: string,
): { strict: string[]; fallbacks: string[] } {
  const legacy = legacyResolutions(raw, cwd);
  const strict = new Set<string>([resolveToCwd(raw, cwd), ...legacy]);
  const fallbacks = new Set<string>();
  if (READ_CANDIDATE_TOOLS.has(toolName))
    for (const c of readCandidates(raw, cwd)) if (!strict.has(c)) fallbacks.add(c);
  if (toolName === "read") {
    for (const resolved of legacy)
      for (const v of legacyReadVariants(resolved)) if (!strict.has(v)) fallbacks.add(v);
  }
  return { strict: [...strict], fallbacks: [...fallbacks] };
}

/**
 * Realpath of the nearest existing ancestor with the remainder re-appended. Dangling symlinks
 * are followed (max 40 hops). Policy-free: callers decide what to do with the result.
 */
export async function resolveThroughSymlinks(absPath: string): Promise<string> {
  let existing = absPath;
  const remainder: string[] = [];
  let hops = 0;
  for (;;) {
    try {
      existing = await realpath(existing);
      break;
    } catch {
      const linkTarget = await readlink(existing).catch(() => undefined);
      if (linkTarget !== undefined && ++hops < 40) {
        // Resolve against the real parent: an earlier symlinked component changes what `..` means.
        existing = path.resolve(await realpath(path.dirname(existing)), linkTarget);
        continue;
      }
      const parent = path.dirname(existing);
      if (parent === existing) break;
      remainder.unshift(path.basename(existing));
      existing = parent;
    }
  }
  return path.join(existing, ...remainder);
}

/** First of the strict then legacy resolutions that is an existing directory (for subagent `cwd` params). */
export async function resolveExistingDirectory(
  raw: string,
  base: string,
): Promise<string | undefined> {
  for (const candidate of [resolveToCwd(raw, base), ...legacyResolutions(raw, base)]) {
    try {
      if ((await stat(candidate)).isDirectory()) return candidate;
    } catch {
      // try next
    }
  }
  return undefined;
}
