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
const GH_ROOT_FLAGS = new Set(["--help", "-h", "--version"]);
export const READ_ONLY_GH_API_METHODS = new Set(["GET", "HEAD"]);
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
/** Where gh's command is in `tokens`, as gh reads it: before it, a flag without its value attached takes the next word. */
export function ghCommandIndex(tokens: string[]): number {
  let index = 1;
  while (index < tokens.length && tokens[index].startsWith("-")) {
    const token = tokens[index];
    const takesNext = token.startsWith("--") ? !token.includes("=") : token.length === 2;
    index += takesNext && !GH_ROOT_FLAGS.has(token) ? 2 : 1;
  }
  return index;
}

export function getGhCommand(tokens: string[]): {
  command?: string;
  subcommand?: string;
  index: number;
} {
  const index = ghCommandIndex(tokens);
  return {
    command: tokens[index]?.toLowerCase(),
    subcommand: tokens[index + 1]?.toLowerCase(),
    index,
  };
}

/** Audit pins cwd and permits local cache writes. Inspection roles may only use -C . */
export function gitCommandParsers(roleLabel: string, profile: "audit" | "inspection") {
  const audit = profile === "audit";

  function getGitSubcommand(tokens: string[]): {
    subcommand?: string;
    index: number;
    reason?: string;
  } {
    let index = 1;
    while (index < tokens.length) {
      const token = tokens[index];
      if (!token.startsWith("-")) break;
      if (audit && token.startsWith("-C")) {
        return {
          index,
          reason:
            "Agent Workflow Audit blocks git -C to keep git inspection pinned to the audited checkout root.",
        };
      }
      if (audit && token.startsWith("-c")) {
        return {
          index,
          reason:
            "Agent Workflow Audit blocks git -c because aliases/config can change command behavior.",
        };
      }
      if (token === "--git-dir" || token.startsWith("--git-dir=")) {
        return {
          index,
          reason: audit
            ? "Agent Workflow Audit blocks git options that can target repositories outside the audited checkout."
            : `${roleLabel} blocks git --git-dir because it can inspect or mutate outside the checkout.`,
        };
      }
      if (token === "--work-tree" || token.startsWith("--work-tree=")) {
        return {
          index,
          reason: audit
            ? "Agent Workflow Audit blocks git options that can target repositories outside the audited checkout."
            : `${roleLabel} blocks git --work-tree because it can inspect or mutate outside the checkout.`,
        };
      }
      if (token === "-C") {
        const gitCwd = tokens[index + 1];
        if (gitCwd !== ".")
          return {
            index,
            reason: `${roleLabel} only allows git -C .; run git from the local checkout.`,
          };
        index += 2;
        continue;
      }
      if (token.startsWith("-C")) {
        if (token !== "-C.")
          return {
            index,
            reason: `${roleLabel} only allows git -C .; run git from the local checkout.`,
          };
        index += 1;
        continue;
      }
      if (token === "--paginate" || token === "-p") {
        return {
          index,
          reason: `${roleLabel} blocks git pagination because pagers can execute local utilities.`,
        };
      }
      if (SAFE_GIT_GLOBAL_FLAGS.has(token)) {
        index += 1;
        continue;
      }
      return {
        index,
        reason: `${roleLabel} blocks git global option ${token}; use direct read-only git inspection commands from the checkout.`,
      };
    }
    return { subcommand: tokens[index]?.toLowerCase(), index };
  }

  function stripTokenQuotes(token: string): string {
    if (
      (token.startsWith("'") && token.endsWith("'")) ||
      (token.startsWith('"') && token.endsWith('"'))
    ) {
      return token.slice(1, -1);
    }
    return token;
  }

  function normalizeFlagValue(value: string | undefined): string | undefined {
    return value ? stripTokenQuotes(value).trim() : undefined;
  }

  function getBlockedGhApiReason(tokens: string[]): string | undefined {
    const parsed = getGhCommand(tokens);
    if (parsed.command !== "api") return undefined;
    const graphql = audit
      ? parsed.subcommand === "graphql"
      : tokens.some((token) => token.toLowerCase() === "graphql");
    if (graphql) {
      return `${roleLabel} blocks gh api graphql because it uses POST/body fields.`;
    }
    for (let index = 1; index < tokens.length; index += 1) {
      const token = tokens[index];
      const lowerToken = token.toLowerCase();
      // `-i` is the one short flag without a value, so only after it can another hide.
      if (/^-i[^=]/.test(token)) {
        return `${roleLabel} blocks grouped gh api flags; pass each one on its own.`;
      }
      if (
        token === "-f" ||
        token === "-F" ||
        token === "--field" ||
        token === "--raw-field" ||
        token === "--input" ||
        lowerToken.startsWith("-f") ||
        lowerToken.startsWith("--field=") ||
        lowerToken.startsWith("--raw-field=") ||
        lowerToken.startsWith("--input=")
      ) {
        return `${roleLabel} allows read-only gh api calls only; request fields and input files are blocked.`;
      }
      if (!audit && (token === "--cache" || lowerToken.startsWith("--cache="))) {
        return `${roleLabel} blocks gh api --cache because it writes local cache files.`;
      }

      let method: string | undefined;
      if (lowerToken === "-x" || lowerToken === "--method")
        method = normalizeFlagValue(tokens[index + 1]);
      else if (lowerToken.startsWith("-x") && token.length > 2)
        method = normalizeFlagValue(token.slice(2).replace(/^=/, ""));
      else if (lowerToken.startsWith("--method="))
        method = normalizeFlagValue(token.slice("--method=".length));
      if (method && !READ_ONLY_GH_API_METHODS.has(method.toUpperCase())) {
        if (audit)
          return "Agent Workflow Audit allows read-only gh api calls only; mutating methods are blocked.";
        return `${roleLabel} allows read-only gh api calls only; methods other than GET and HEAD are blocked.`;
      }
    }
    return undefined;
  }

  return { getGitSubcommand, getBlockedGhApiReason };
}
