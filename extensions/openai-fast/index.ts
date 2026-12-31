import { registerLegacyFast } from "./legacy-fast.ts";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function openAIFastExtension(pi: ExtensionAPI): void {
  registerLegacyFast(pi, "openai-fast");
}
