// Generated copy of shared/expand-hint/expand-hint.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { KeybindingHints, Theme } from "@earendil-works/pi-coding-agent";

export function formatExpandHint(
  theme: Pick<Theme, "fg">,
  context?: Partial<Pick<KeybindingHints, "keyHint">>,
): string {
  if (typeof context?.keyHint !== "function") return theme.fg("muted", "(Ctrl+O to expand)");
  return `${theme.fg("muted", "(")}${context.keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
}
