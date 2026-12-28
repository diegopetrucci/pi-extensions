// Generated copy of shared/legacy-fast/legacy-fast.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// Frozen migration target, independent of the current Fast request beta.
const FAST_BETA = "fast-mode-2026-02-01";
export function stripFastBeta(headers: Record<string, string> | undefined): void {
  if (!headers) return;
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() !== "anthropic-beta") continue;
    const next = headers[key]
      .split(",")
      .map((part) => part.trim())
      .filter((part) => part && part !== FAST_BETA);
    if (next.length === 0) delete headers[key];
    else headers[key] = next.join(",");
  }
}

// The retired packages only clear status and headers that survive /reload.
// The unified Fast extension owns settings, commands and provider requests.
export function registerLegacyFast(pi: ExtensionAPI, id: string): void {
  pi.on("session_start", (_event, ctx) => {
    stripFastBeta(ctx.model?.headers);
    if (!ctx.hasUI) return;
    ctx.ui.setStatus(id, undefined);
    ctx.ui.notify(
      `${id} is deprecated and no longer changes provider requests. Use the unified fast extension (/fast) instead.`,
      "warning",
    );
  });
}
