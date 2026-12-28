// Generated copy of shared/subagent-tool-calls/tool-history.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { Theme } from "@earendil-works/pi-coding-agent";
import type { TrackedToolCall } from "./subagent-tool-calls.ts";

export function formatToolLines<T extends TrackedToolCall>(
  calls: readonly T[],
  expanded: boolean,
  theme: Pick<Theme, "fg">,
  format: (call: T) => string,
): string[] {
  const toolLines = calls.slice(expanded ? 0 : -6).map((call) => {
    const callIcon = call.isError ? theme.fg("error", "✗") : theme.fg("dim", "→");
    return `${callIcon} ${theme.fg("toolOutput", format(call))}`;
  });
  if (!expanded && calls.length > 6) toolLines.unshift(theme.fg("muted", "…"));
  return toolLines;
}
