// Generated copy of shared/subagent-project-trust/subagent-project-trust.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/**
 * Derive project-trust for an isolated subagent session from the host tool context.
 *
 * Fails closed: returns false if the host has not trusted the project, if
 * `isProjectTrusted` is missing on an older Pi host, if the subagent runs in a
 * different directory, or if realpath resolution fails. That keeps an untrusted
 * project's `.pi/mcp.json` from being loaded by the MCP extension.
 */
import { realpathSync } from "node:fs";

export function resolveSubagentProjectTrusted(
  ctx: { cwd: string; isProjectTrusted(): boolean },
  subagentCwd: string,
): boolean {
  const hostTrusted =
    typeof (ctx as { isProjectTrusted?: unknown }).isProjectTrusted === "function"
      ? ctx.isProjectTrusted()
      : false;
  if (!hostTrusted) return false;
  try {
    return realpathSync(subagentCwd) === realpathSync(ctx.cwd);
  } catch {
    return false;
  }
}
