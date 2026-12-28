import type { KeybindingHints, Theme } from "@earendil-works/pi-coding-agent";

export function formatExpandHint(
  theme: Pick<Theme, "fg">,
  context?: Partial<Pick<KeybindingHints, "keyHint">>,
): string {
  if (typeof context?.keyHint !== "function") return theme.fg("muted", "(Ctrl+O to expand)");
  return `${theme.fg("muted", "(")}${context.keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
}
