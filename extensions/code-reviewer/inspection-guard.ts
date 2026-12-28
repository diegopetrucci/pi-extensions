// Generated copy of shared/subagent-runtime/inspection-guard.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { checkInspectionPath } from "./checkout-path-guard.ts";
import type { createReadOnlyBash } from "./read-only-bash.ts";
import type { isSubagentMcpTool } from "./subagent-mcp.ts";
import { createTurnGuard, type CheckoutGuardOptions } from "./subagent-runtime.ts";

export const MAX_TURNS = 8;
export const MAX_RUN_MS = 8 * 60 * 1000;
const DEFAULT_BASH_TIMEOUT_SECONDS = 30;
export const READ_ONLY_TOOL_NAMES = new Set(["read", "grep", "find", "ls", "bash"]);

type InspectionPolicy = {
  role: string;
  isSubagentMcpTool: typeof isSubagentMcpTool;
  checkInspectionPath: typeof checkInspectionPath;
  guardBashCommand: ReturnType<typeof createReadOnlyBash>["guardBashCommand"];
};

export function inspectionGuard(policy: InspectionPolicy) {
  const { role, isSubagentMcpTool, checkInspectionPath, guardBashCommand } = policy;
  return (options: CheckoutGuardOptions): ExtensionFactory => {
    return (pi) => {
      const turn = createTurnGuard(options);

      pi.on("turn_start", async (event) => {
        turn.start(event.turnIndex);
      });

      pi.on("tool_call", async (event) => {
        if (!READ_ONLY_TOOL_NAMES.has(event.toolName) && !isSubagentMcpTool(event.toolName)) {
          return {
            block: true,
            reason: `${role} exposes read-only built-in tools and MCP tools; ${event.toolName} is not allowed.`,
          };
        }

        if (turn.isFinal()) {
          return {
            block: true,
            reason: `Tool use is disabled on final ${role} turn ${options.maxTurns}/${options.maxTurns}. Answer now with the evidence already gathered.`,
          };
        }

        const pathReason = await checkInspectionPath(options.cwd, event.toolName, event.input);
        if (pathReason) return { block: true, reason: pathReason };

        if (event.toolName === "bash") {
          const input = event.input;
          if (typeof input.timeout !== "number") input.timeout = DEFAULT_BASH_TIMEOUT_SECONDS;
          const command = typeof input.command === "string" ? input.command : "";
          const guarded = await guardBashCommand(command, options.cwd);
          if (guarded.reason !== undefined) return { block: true, reason: guarded.reason };
          input.command = guarded.command;
        }

        return undefined;
      });

      pi.on("tool_result", async (event) => ({
        content: [
          ...(event.content ?? []),
          {
            type: "text",
            text: `\n\n[${role} turn budget] turn ${turn.label()}`,
          },
        ],
      }));
    };
  };
}
