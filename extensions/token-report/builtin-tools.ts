// Generated copy of shared/builtin-tools/builtin-tools.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Tools enabled for Developer and supported by Quiet Tools. */
export const BUILTIN_TOOL_NAMES = ["read", "write", "edit", "grep", "find", "ls", "bash"] as const;
export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];

// Reporting includes native tools even when their execution is disabled.
export const NATIVE_TOOL_NAMES = [...BUILTIN_TOOL_NAMES, "powershell"] as const;
