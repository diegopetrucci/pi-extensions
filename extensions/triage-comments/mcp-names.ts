// Generated copy of shared/subagent-mcp/mcp-names.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export const NATIVE_PREFIX = "mcp__";
export const RESOURCE_NAMES = [
  "list_mcp_resources",
  "list_mcp_resource_templates",
  "read_mcp_resource",
] as const;

export function isNativeMcpName(name: string) {
  return (
    (name.startsWith(NATIVE_PREFIX) && name.length > NATIVE_PREFIX.length) ||
    RESOURCE_NAMES.some((resource) => name === resource)
  );
}
