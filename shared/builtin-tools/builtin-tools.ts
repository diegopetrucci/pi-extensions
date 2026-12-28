/** Tools enabled for Developer and supported by Quiet Tools. */
export const BUILTIN_TOOL_NAMES = ["read", "write", "edit", "grep", "find", "ls", "bash"] as const;
export type BuiltinToolName = (typeof BUILTIN_TOOL_NAMES)[number];

// Reporting includes native tools even when their execution is disabled.
export const NATIVE_TOOL_NAMES = [...BUILTIN_TOOL_NAMES, "powershell"] as const;
