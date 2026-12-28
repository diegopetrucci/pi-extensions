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
import { lstat, readlink, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const READ_CANDIDATES = ["read", "edit", "ls", "grep", "find"] as const;
export type PiPathToolName = (typeof READ_CANDIDATES)[number] | "write";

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

const READ_CANDIDATE_TOOLS = new Set<string>(READ_CANDIDATES);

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

const MAX_SYMLINK_HOPS = 40;

/**
 * Where the kernel would actually create/open `absPath`, with symlinks (including dangling ones)
 * followed. Policy-free: callers decide what to do with the result. Throws ELOOP-like after 40
 * hops; callers treat a thrown error as blocked.
 *
 * This is a component-by-component walk because a link target cannot be collapsed with
 * path.resolve: the kernel follows symlinked components inside the target before applying `..`
 * (`link -> ../pivot/../new.txt` with `pivot` a symlink lands beside pivot's target, not beside
 * `link`'s parent). `..` is only applied to the prefix, which is symlink-free, so dirname is exact.
 */
export async function resolveThroughSymlinks(absPath: string): Promise<string> {
  // Windows (unvalidated): a drive-relative `\foo` target and `\\?\` junction targets fail
  // closed or stay on the current drive.
  const split = (p: string) => p.split(process.platform === "win32" ? /[\\/]+/ : "/");
  const resolved = path.resolve(absPath);
  let prefix = path.parse(resolved).root;
  const pending = split(resolved.slice(prefix.length)).reverse();
  let hops = 0;
  while (pending.length > 0) {
    const name = pending.pop()!;
    if (name === "" || name === ".") continue;
    if (name === "..") {
      prefix = path.dirname(prefix);
      continue;
    }
    const joined = path.join(prefix, name);
    let info;
    try {
      info = await lstat(joined);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "ENOENT" && code !== "ENOTDIR") throw error;
      // Tool calls in one batch are guarded before any runs, so this component may exist by write
      // time and a later `..` could then be redirected through a symlink: fail closed. Without
      // `..`, later directories are real, so the lexical append is exact.
      if (pending.includes("..")) {
        throw Object.assign(
          new Error(`ENOENT: unresolved '..' after missing component: ${absPath}`),
          { code: "ENOENT" },
        );
      }
      return path.resolve(await realpath(prefix), name, ...pending.reverse());
    }
    if (!info.isSymbolicLink()) {
      prefix = joined;
      continue;
    }
    if (++hops > MAX_SYMLINK_HOPS) {
      throw Object.assign(new Error(`ELOOP: too many symbolic links: ${absPath}`), {
        code: "ELOOP",
      });
    }
    const target = await readlink(joined);
    if (path.isAbsolute(target)) prefix = path.parse(target).root;
    pending.push(...split(target.slice(path.isAbsolute(target) ? prefix.length : 0)).reverse());
  }
  // Canonicalise roots and on-disk casing (e.g. /private/tmp) to match realpath(cwd).
  return realpath(prefix);
}

/**
 * The existing directory a subagent `cwd` param names: the first strict or legacy resolution that
 * is a directory. Undefined when none exists. Throws when candidates are distinct directories
 * (deduped by realpath), so the cwd never silently moves between checkouts.
 */
export async function resolveExistingDirectory(
  raw: string,
  base: string,
): Promise<string | undefined> {
  const matches = new Map<string, string>();
  for (const candidate of [resolveToCwd(raw, base), ...legacyResolutions(raw, base)]) {
    try {
      if (!(await stat(candidate)).isDirectory()) continue;
      const real = await realpath(candidate);
      if (!matches.has(real)) matches.set(real, candidate);
    } catch {
      // not an existing directory
    }
  }
  if (matches.size > 1) {
    throw new Error(
      `cwd ${JSON.stringify(raw)} is ambiguous: it matches ${[...matches.values()].join(", ")}; refusing to guess`,
    );
  }
  return matches.values().next().value;
}

/**
 * Resolve a subagent `cwd` param against the host cwd. Missing params keep the host cwd.
 * Ambiguous or non-directory requests fail closed as Invalid parameters.
 */
export async function resolveRunCwd(baseCwd: string, requested: unknown): Promise<string> {
  const base = path.resolve(baseCwd);
  if (requested === undefined) return base;
  if (typeof requested !== "string" || !requested.trim())
    throw new Error("Invalid parameters: expected cwd to be a non-empty string when provided.");
  let resolved: string | undefined;
  try {
    resolved = await resolveExistingDirectory(requested, base);
  } catch (error) {
    throw new Error(
      `Invalid parameters: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  if (!resolved) {
    let shown = requested;
    try {
      shown = resolveToCwd(requested, base);
    } catch {
      // keep the raw string when resolution itself fails
    }
    throw new Error(`Invalid parameters: cwd is not an existing directory: ${shown}`);
  }
  return resolved;
}

/** Return the first escaping path. Each caller chooses its own allowed roots. */
export async function firstOutsideToolPath(
  tool: string,
  raw: string,
  cwd: string,
  allowed: (candidate: string) => boolean,
): Promise<string | undefined> {
  const { strict, fallbacks } = toolPathCandidates(tool, raw, cwd);
  for (const candidate of strict) {
    const resolved = await resolveThroughSymlinks(candidate);
    if (!allowed(resolved)) return resolved;
  }
  for (const variant of fallbacks) {
    // Spelling variants can rewrite the checkout itself. Pi only uses these when present.
    if (
      !allowed(variant) &&
      !(await lstat(variant).then(
        () => true,
        () => false,
      ))
    )
      continue;
    const resolved = await resolveThroughSymlinks(variant);
    if (!allowed(resolved)) return resolved;
  }
  return undefined;
}
