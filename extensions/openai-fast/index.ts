import { stripFastBeta } from "./legacy-fast.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const EXTENSION_ID = "openai-fast";

const DEPRECATION_NOTICE =
  "openai-fast is deprecated and no longer changes provider requests. Use the unified fast extension (/fast) instead.";

/**
 * Deprecated leftover of the provider-specific Fast stack.
 * The collection loads extensions/fast only. This package keeps the published
 * npm name working. It does not read config, register commands, or inject Fast
 * fields. Startup only clears leftover footer status and the Fast beta header,
 * which /reload otherwise keeps from the previous extension runtime.
 */
export default function openAIFastExtension(pi: ExtensionAPI): void {
  pi.on("session_start", (_event, ctx) => {
    stripFastBeta(ctx.model?.headers);
    if (!ctx.hasUI) return;
    ctx.ui.setStatus(EXTENSION_ID, undefined);
    ctx.ui.notify(DEPRECATION_NOTICE, "warning");
  });
}
