/**
 * Shared MCP tool identity module.
 *
 * The /mcp/i check applies only to scheme-prefixed package identifiers (`npm:`
 * or `git:`). Pi sets sourceInfo.source to an absolute filesystem path for
 * locally-loaded packages, and a bare path such as
 * "/work/mcp-experiments/tools" carries no reliable MCP evidence.
 */

import type { ToolInfo } from "@earendil-works/pi-coding-agent";

/**
 * Classifies a tool as an MCP proxy, a direct MCP tool, or non-MCP.
 *
 * Returns "proxy" when the tool name is "mcp", "direct" when sourceInfo.source
 * matches /^(npm|git):/ and /mcp/i, or when a native MCP name has no source.
 * Attribution is an estimate and grants no permission to run a tool.
 */
export function getMcpToolKind(
  toolName: string,
  toolInfo?: Pick<ToolInfo, "sourceInfo">,
): "proxy" | "direct" | undefined {
  if (toolName === "mcp") {
    return "proxy";
  }
  const source = toolInfo?.sourceInfo?.source;
  if (!source && /^mcp__.+/.test(toolName)) return "direct";
  if (typeof source === "string" && /^(npm|git):/.test(source) && /mcp/i.test(source)) {
    return "direct";
  }
  return undefined;
}
