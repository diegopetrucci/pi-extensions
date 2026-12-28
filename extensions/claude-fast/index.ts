import { registerLegacyFast } from "./legacy-fast.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function claudeFastExtension(pi: ExtensionAPI): void {
  registerLegacyFast(pi, "claude-fast");
}
