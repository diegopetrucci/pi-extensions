// Generated copy of shared/builtin-tools/builtin-tools.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Full Pi tool inventory. Restricted agents keep their own narrower allowlists. */
export const BUILTIN_TOOL_NAMES = ["read", "write", "edit", "grep", "find", "ls", "bash"] as const;
export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];
