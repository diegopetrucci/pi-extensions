import {
  BUILTIN_TOOL_NAMES,
  type BuiltinToolName,
} from "../../extensions/quiet-tools/builtin-tools.ts";

const quietToolArgs = {
  bash: { command: "echo hello" },
  edit: { file_path: "README.md" },
  find: { pattern: "src/**/*.ts" },
  grep: { pattern: "TODO" },
  ls: { path: "." },
  read: { path: "README.md" },
  write: { path: "README.md", content: "" },
} satisfies Record<BuiltinToolName, Record<string, unknown>>;

export const quietToolCases = BUILTIN_TOOL_NAMES.map(
  (name) => [name, quietToolArgs[name]] as const,
);
