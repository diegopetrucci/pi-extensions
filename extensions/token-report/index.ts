import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

import { createTokensCommandHandler } from "./report.ts";

export {
  analyzeCurrentSessionUsage,
  analyzeSessionEntries,
  type SessionUsageAnalysis,
} from "./tokens-analyzer.ts";
export { buildTokensReportHtml, createTokensCommandHandler } from "./report.ts";

const TOKENS_COMMAND_DESCRIPTION =
  "Open a local HTML report of where this session's token spend went";

export default function tokenReport(pi: ExtensionAPI): void {
  pi.registerCommand("tokens", {
    description: TOKENS_COMMAND_DESCRIPTION,
    handler: createTokensCommandHandler(pi),
  });
}
