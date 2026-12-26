// Generated copy of shared/checkout-path-guard/checkout-path-guard.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/**
 * Checkout containment guards shared by read-only subagent path checks.
 *
 * A path is allowed if it resolves inside either the realpath'd root or the
 * lexical cwd, the latter covering a root whose realpath failed.
 */
import { realpath } from "node:fs/promises";
import path from "node:path";

import { isInside } from "./is-inside.ts";
import { firstOutsideToolPath } from "./pi-tool-paths.ts";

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
  try {
    const resolved = await firstOutsideToolPath(
      toolName,
      typeof rawPath === "string" ? rawPath : ".",
      cwd,
      (p) => isInside(root, p) || isInside(lexicalCwd, p),
    );
    if (resolved !== undefined)
      return `${toolName} is limited to the ${checkoutLabel}: ${resolved}`;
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
