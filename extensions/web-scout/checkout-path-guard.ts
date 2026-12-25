// Generated copy of shared/checkout-path-guard/checkout-path-guard.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/**
 * Checkout containment guards shared by read-only subagent path checks.
 *
 * A path is allowed if it resolves inside either the realpath'd root or the
 * lexical cwd, the latter covering a root whose realpath failed.
 */
import { lstat, realpath } from "node:fs/promises";
import path from "node:path";

import { isInside } from "./is-inside.ts";
import { resolveThroughSymlinks, toolPathCandidates } from "./pi-tool-paths.ts";

export async function assertToolPathInsideCwd(
  cwd: string,
  rawPath: unknown,
  toolName: string,
  checkoutLabel = "local checkout",
): Promise<string | undefined> {
  if (rawPath !== undefined && typeof rawPath !== "string")
    return `${toolName} path must be a string.`;
  const root = await realpath(cwd).catch(() => path.resolve(cwd));
  const lexicalCwd = path.resolve(cwd);
  const escapes = (resolved: string) =>
    !isInside(root, resolved) && !isInside(lexicalCwd, resolved);
  try {
    const { strict, fallbacks } = toolPathCandidates(
      toolName,
      typeof rawPath === "string" ? rawPath : ".",
      cwd,
    );
    // Every strict candidate (as-written and Pi <=1.10 `@`/Unicode-space resolutions) is checked regardless of existence, following
    // symlinks through the nearest existing ancestor and dangling links.
    for (const candidate of strict) {
      const resolved = await resolveThroughSymlinks(candidate);
      if (escapes(resolved)) return `${toolName} is limited to the ${checkoutLabel}: ${resolved}`;
    }
    // Spelling-variant fallbacks (Pi uses one only if it exists): strict when lexically inside the checkout; otherwise
    // they only matter if they exist (they also rewrite the checkout's own name).
    for (const variant of fallbacks) {
      const lexicallyInside = isInside(root, variant) || isInside(lexicalCwd, variant);
      if (
        !lexicallyInside &&
        !(await lstat(variant).then(
          () => true,
          () => false,
        ))
      )
        continue;
      const resolved = await resolveThroughSymlinks(variant);
      if (escapes(resolved)) return `${toolName} is limited to the ${checkoutLabel}: ${resolved}`;
    }
  } catch {
    return `${toolName} path could not be resolved safely.`;
  }
  return undefined;
}

export function getUnsafePathPatternReason(value: unknown, label: string): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== "string") return `${label} must be a string.`;
  if (path.isAbsolute(value)) return `${label} must be relative to the local checkout.`;
  if (/(^|[/\\])\.\.(?:[/\\]|$)/.test(value))
    return `${label} must not traverse outside the local checkout.`;
  return undefined;
}
