// Generated copy of shared/read-only-bash/git-read-policy.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
const SAFE_GIT_BRANCH_FLAGS = new Set([
  "-a",
  "--all",
  "-r",
  "--remotes",
  "-v",
  "-vv",
  "--verbose",
  "-l",
  "--list",
  "--show-current",
  "--column",
  "--no-column",
  "--color",
  "--no-color",
  "-i",
  "--ignore-case",
]);
const SAFE_GIT_BRANCH_VALUE_FLAGS = new Set([
  "--contains",
  "--no-contains",
  "--merged",
  "--no-merged",
  "--points-at",
  "--sort",
  "--format",
]);
const GIT_BRANCH_LISTING_FLAGS = new Set([
  "-a",
  "--all",
  "-r",
  "--remotes",
  "-l",
  "--list",
  "--contains",
  "--no-contains",
  "--merged",
  "--no-merged",
  "--points-at",
]);
export const SAFE_GIT_GLOBAL_FLAGS = new Set(["--no-pager", "--no-optional-locks"]);
export const GH_GLOBAL_OPTIONS_WITH_VALUE = new Set([
  "--repo",
  "-R",
  "--hostname",
  "--jq",
  "-q",
  "--template",
]);
export const MUTATING_GH_API_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
export const READ_ONLY_GIT_SUBCOMMANDS: ReadonlySet<string> = new Set([
  "blame",
  "cat-file",
  "describe",
  "diff",
  "for-each-ref",
  "log",
  "ls-files",
  "ls-tree",
  "merge-base",
  "name-rev",
  "remote",
  "rev-parse",
  "shortlog",
  "show",
  "show-ref",
  "status",
  "whatchanged",
]);
export function isSafeGitBranchCommand(tokens: string[], subcommandIndex: number): boolean {
  const args = tokens.slice(subcommandIndex + 1);
  if (args.length === 0) return true;
  let hasListingMode = false;
  let hasPositional = false;
  for (const arg of args) {
    if (!arg.startsWith("-")) {
      hasPositional = true;
      continue;
    }
    const name = arg.split("=", 1)[0] ?? "";
    const hasValue = arg.includes("=");
    if (!hasValue && SAFE_GIT_BRANCH_FLAGS.has(arg)) {
      if (GIT_BRANCH_LISTING_FLAGS.has(arg)) hasListingMode = true;
      continue;
    }
    if (SAFE_GIT_BRANCH_VALUE_FLAGS.has(name)) {
      if (GIT_BRANCH_LISTING_FLAGS.has(name)) hasListingMode = true;
      continue;
    }
    return false;
  }
  if (args.includes("--show-current")) return !hasPositional;
  return !hasPositional || hasListingMode;
}
export function isSafeGitRemoteCommand(
  tokens: string[],
  subcommandIndex: number,
  allowShow = false,
): boolean {
  const args = tokens.slice(subcommandIndex + 1);
  if (args.length === 0) return true;
  if (args.length === 1 && (args[0] === "-v" || args[0] === "--verbose")) return true;
  const action = args.find((arg) => !arg.startsWith("-"));
  return (allowShow && action === "show") || action === "get-url";
}
