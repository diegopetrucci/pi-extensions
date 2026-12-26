// Generated copy of shared/expand-hint/expand-hint.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export function formatExpandHint(
  theme: { fg(color: any, text: string): string },
  context?: { keyHint?: (keybinding: any, description: string) => string },
): string {
  if (typeof context?.keyHint !== "function") return theme.fg("muted", "(Ctrl+O to expand)");
  return `${theme.fg("muted", "(")}${context.keyHint("app.tools.expand", "to expand")}${theme.fg("muted", ")")}`;
}
