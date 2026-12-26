// Generated copy of shared/read-only-bash/read-only-bash.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import * as path from "node:path";

export function createReadOnlyBash(roleLabel: string) {
  const READ_ONLY_BASH_COMMANDS = new Set(["gh", "git", "pwd"]);
  const READ_ONLY_GIT_SUBCOMMANDS = new Set([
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
  // Flags that make `git branch` list instead of create a branch from positional args.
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
  const SAFE_GIT_GLOBAL_FLAGS = new Set(["--no-pager", "--no-optional-locks"]);
  const SAFE_GIT_CONFIG_OVERRIDES = [
    "core.pager=cat",
    "core.fsmonitor=false",
    "diff.external=",
    "log.showSignature=false",
  ];
  const GIT_SUBCOMMAND_SAFE_FLAGS: Partial<Record<string, string[]>> = {
    blame: ["--no-textconv"],
    diff: ["--no-ext-diff", "--no-textconv"],
    log: ["--no-ext-diff", "--no-textconv"],
    show: ["--no-ext-diff", "--no-textconv"],
    whatchanged: ["--no-ext-diff", "--no-textconv"],
  };
  const GIT_OPTIONS_REQUIRING_LOCAL_FILE = [
    {
      flag: "--pathspec-from-file",
      blockedPrefixes: ["--pathspec"],
      reason: `${roleLabel} blocks git --pathspec-from-file because it can read local files outside built-in path guards.`,
    },
    {
      flag: "--ignore-revs-file",
      blockedPrefixes: ["--ignore-rev"],
      reason: `${roleLabel} blocks git --ignore-revs-file because it can read local files outside built-in path guards.`,
    },
  ] as const;
  const GIT_SUBCOMMAND_OPTIONS_REQUIRING_LOCAL_FILE: Partial<
    Record<string, Array<{ reason: string; matches: (token: string) => boolean }>>
  > = {
    blame: [
      {
        reason: `${roleLabel} blocks git blame --contents because it can read local files outside built-in path guards.`,
        matches: (token) => {
          if (!token.startsWith("--")) return false;
          const option = token.split("=", 1)[0]?.toLowerCase() ?? "";
          return option === "--contents" || option.startsWith("--con");
        },
      },
      {
        reason: `${roleLabel} blocks git blame -S because it can read local revs files outside built-in path guards.`,
        matches: (token) => token === "-S" || (token.startsWith("-S") && token.length > 2),
      },
    ],
    "ls-files": [
      {
        reason: `${roleLabel} blocks git ls-files -X/--exclude-from because it can read local files outside built-in path guards.`,
        matches: (token) => token === "-X" || (token.startsWith("-X") && token.length > 2),
      },
      {
        reason: `${roleLabel} blocks git ls-files -X/--exclude-from because it can read local files outside built-in path guards.`,
        matches: (token) => {
          if (!token.startsWith("--")) return false;
          const option = token.split("=", 1)[0]?.toLowerCase() ?? "";
          return option === "--exclude-from" || option.startsWith("--exclude-f");
        },
      },
    ],
  };
  const GH_GLOBAL_OPTIONS_WITH_VALUE = new Set([
    "--repo",
    "-R",
    "--hostname",
    "--jq",
    "-q",
    "--template",
  ]);
  const MUTATING_GH_API_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
  const MUTATING_GH_SUBCOMMANDS = new Map([
    ["repo", ["archive", "clone", "create", "delete", "edit", "fork", "rename", "sync"]],
    [
      "pr",
      [
        "checkout",
        "close",
        "comment",
        "create",
        "edit",
        "lock",
        "merge",
        "ready",
        "reopen",
        "review",
        "unlock",
      ],
    ],
    [
      "issue",
      ["close", "comment", "create", "delete", "edit", "lock", "reopen", "transfer", "unlock"],
    ],
    ["release", ["create", "delete", "edit", "upload"]],
    ["workflow", ["run"]],
    ["run", ["cancel", "delete", "rerun"]],
    ["gist", ["create", "delete", "edit"]],
  ]);

  function stripTokenQuotes(token: string): string {
    if (
      (token.startsWith("'") && token.endsWith("'")) ||
      (token.startsWith('"') && token.endsWith('"'))
    ) {
      return token.slice(1, -1);
    }
    return token;
  }

  type ShellTokenizeResult = {
    tokens: string[];
    reason?: string;
  };

  function tokenizeShellCommand(command: string): ShellTokenizeResult {
    const tokens: string[] = [];
    let token = "";
    let tokenStarted = false;
    let inSingleQuote = false;
    let inDoubleQuote = false;

    const pushToken = () => {
      if (!tokenStarted) return;
      tokens.push(token);
      token = "";
      tokenStarted = false;
    };

    for (let index = 0; index < command.length; index += 1) {
      const char = command[index];
      const next = command[index + 1] ?? "";

      if (inSingleQuote) {
        if (char === "'") {
          inSingleQuote = false;
          continue;
        }
        token += char;
        tokenStarted = true;
        continue;
      }

      if (char === "\\") {
        return {
          tokens,
          reason: `${roleLabel} blocks shell escape sequences; pass plain git, gh, or pwd arguments without backslashes.`,
        };
      }

      if (inDoubleQuote) {
        if (char === '"') {
          inDoubleQuote = false;
          continue;
        }
        if (char === "`" || char === "$") {
          return {
            tokens,
            reason:
              char === "`" || next === "("
                ? `${roleLabel} blocks command substitution.`
                : `${roleLabel} blocks shell expansion in double quotes.`,
          };
        }
        token += char;
        tokenStarted = true;
        continue;
      }

      if (char === "\n" || char === "\r") {
        return {
          tokens,
          reason: `${roleLabel} allows one git, gh, or pwd invocation only; pipelines, shell control operators, and multiple commands are blocked.`,
        };
      }
      if (/\s/.test(char)) {
        pushToken();
        continue;
      }
      if (char === "'") {
        inSingleQuote = true;
        tokenStarted = true;
        continue;
      }
      if (char === '"') {
        inDoubleQuote = true;
        tokenStarted = true;
        continue;
      }
      if (char === "`") return { tokens, reason: `${roleLabel} blocks command substitution.` };
      if (char === "$") {
        return {
          tokens,
          reason:
            next === "'" || next === '"'
              ? `${roleLabel} blocks ANSI-C and localized shell quotes.`
              : next === "("
                ? `${roleLabel} blocks command substitution.`
                : `${roleLabel} blocks shell expansion.`,
        };
      }
      if (/[;&|()]/.test(char)) {
        return {
          tokens,
          reason: `${roleLabel} allows one git, gh, or pwd invocation only; pipelines, shell control operators, and multiple commands are blocked.`,
        };
      }
      if (char === ">" || char === "<") {
        return {
          tokens,
          reason: `${roleLabel} blocks shell redirection to keep inspection read-only.`,
        };
      }
      if (char === "{" || char === "}")
        return { tokens, reason: `${roleLabel} blocks shell brace expansion.` };
      if (char === "*" || char === "?" || char === "[" || char === "]") {
        return { tokens, reason: `${roleLabel} blocks shell glob expansion.` };
      }
      if (char === "~" && !tokenStarted)
        return { tokens, reason: `${roleLabel} blocks shell home-directory expansion.` };

      token += char;
      tokenStarted = true;
    }

    if (inSingleQuote || inDoubleQuote)
      return { tokens, reason: `${roleLabel} blocks unterminated or malformed shell quoting.` };
    pushToken();
    return { tokens };
  }

  function tokenizeSegment(segment: string): string[] {
    return tokenizeShellCommand(segment).tokens;
  }

  function shellQuoteToken(token: string): string {
    return `'${token.replace(/'/g, `'"'"'`)}'`;
  }

  function getExecutableName(token: string): string {
    return path.basename(token).toLowerCase();
  }

  function getShellSyntaxReason(command: string): string | undefined {
    return tokenizeShellCommand(command).reason;
  }

  function getUnsafeGitTokenPathReason(token: string): string | undefined {
    const valueParts = [token];
    const equalsIndex = token.indexOf("=");
    if (equalsIndex >= 0 && equalsIndex < token.length - 1)
      valueParts.push(token.slice(equalsIndex + 1));
    for (const value of valueParts) {
      const normalized = value.startsWith("@") ? value.slice(1) : value;
      if (normalized === "~" || normalized.startsWith("~/") || /^~[^/\\]*/.test(normalized)) {
        return `${roleLabel} git arguments must not use home-directory paths; use built-in read/grep/find/ls for local files.`;
      }
      if (path.isAbsolute(normalized)) {
        return `${roleLabel} git arguments must not use absolute filesystem paths; use built-in read/grep/find/ls for local files.`;
      }
      if (/(^|[/\\])\.\.(?:[/\\]|$)/.test(normalized)) {
        return `${roleLabel} git arguments must not traverse outside the local checkout.`;
      }
    }
    return undefined;
  }

  function getBlockedPwdReason(tokens: string[]): string | undefined {
    const args = tokens.slice(1);
    if (args.length === 0) return undefined;
    if (args.length === 1 && (args[0] === "-P" || args[0] === "-L")) return undefined;
    return `${roleLabel} allows pwd only with no arguments or -P/-L.`;
  }

  function getGitSubcommand(tokens: string[]): {
    subcommand?: string;
    index: number;
    reason?: string;
  } {
    let index = 1;
    while (index < tokens.length) {
      const token = tokens[index];
      if (!token.startsWith("-")) break;
      if (token === "--git-dir" || token.startsWith("--git-dir=")) {
        return {
          index,
          reason: `${roleLabel} blocks git --git-dir because it can inspect or mutate outside the checkout.`,
        };
      }
      if (token === "--work-tree" || token.startsWith("--work-tree=")) {
        return {
          index,
          reason: `${roleLabel} blocks git --work-tree because it can inspect or mutate outside the checkout.`,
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

  function isSafeGitBranchCommand(tokens: string[], subcommandIndex: number): boolean {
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

  function isSafeGitRemoteCommand(tokens: string[], subcommandIndex: number): boolean {
    const args = tokens.slice(subcommandIndex + 1);
    if (args.length === 0) return true;
    if (args.length === 1 && (args[0] === "-v" || args[0] === "--verbose")) return true;
    const remoteAction = args.find((arg) => !arg.startsWith("-"));
    if (remoteAction !== "get-url") return false;
    return true;
  }

  function isBlockedGitLocalFileOption(
    token: string,
    flag: string,
    blockedPrefixes: readonly string[],
  ): boolean {
    if (!token.startsWith("--")) return false;
    const option = token.split("=", 1)[0]?.toLowerCase() ?? "";
    if (option === flag) return true;
    return blockedPrefixes.some((prefix) => option.startsWith(prefix));
  }

  function getUnsafeGitArgumentReason(
    tokens: string[],
    parsed: { subcommand?: string; index: number },
  ): string | undefined {
    for (let index = 1; index < tokens.length; index += 1) {
      const token = tokens[index];
      const lowerToken = token.toLowerCase();
      if (token === "--no-index" || token.startsWith("--no-index=")) {
        return `${roleLabel} blocks git --no-index because it can inspect arbitrary filesystem paths outside the checkout.`;
      }
      if (token === "--paginate" || token.startsWith("--paginate=")) {
        return `${roleLabel} blocks git --paginate because pagers can execute local utilities.`;
      }
      if (token === "--open-files-in-pager" || token.startsWith("--open-files-in-pager=")) {
        return `${roleLabel} blocks git --open-files-in-pager because it can execute local utilities.`;
      }
      if (token === "-O" || token.startsWith("-O")) {
        return `${roleLabel} blocks git -O because it can execute local utilities for some subcommands.`;
      }
      if (token === "--ext-diff" || token.startsWith("--ext-diff=")) {
        return `${roleLabel} blocks git --ext-diff because it can execute external diff helpers.`;
      }
      if (token === "--textconv" || token.startsWith("--textconv=")) {
        return `${roleLabel} blocks git --textconv because it can execute external text conversion filters.`;
      }
      if (token === "--filters" || token.startsWith("--filters=")) {
        return `${roleLabel} blocks git --filters because it can execute clean/smudge filters from local config.`;
      }
      if (token === "--show-signature" || lowerToken.startsWith("--show-signat")) {
        return `${roleLabel} blocks git signature verification flags because they can execute configured GPG helpers.`;
      }
      if (token === "--help" || token.startsWith("--help=")) {
        return `${roleLabel} blocks git help output because it can execute configured help, man, or browser helpers.`;
      }
      if (token.includes("%G") || /%\((?:[^)]*signature[^)]*)\)/i.test(token)) {
        return `${roleLabel} blocks git signature format atoms because they can execute configured GPG helpers.`;
      }
      if (token === "--output" || token.startsWith("--output=")) {
        return `${roleLabel} blocks git output-writing flags.`;
      }
      for (const { flag, blockedPrefixes, reason } of GIT_OPTIONS_REQUIRING_LOCAL_FILE) {
        if (isBlockedGitLocalFileOption(token, flag, blockedPrefixes)) return reason;
      }
      if (index > parsed.index) {
        for (const option of GIT_SUBCOMMAND_OPTIONS_REQUIRING_LOCAL_FILE[parsed.subcommand ?? ""] ??
          []) {
          if (option.matches(token)) return option.reason;
        }
      }
      const pathReason = getUnsafeGitTokenPathReason(token);
      if (pathReason) return pathReason;
    }
    return undefined;
  }

  function buildSafeGitCommand(tokens: string[]): string {
    const parsed = getGitSubcommand(tokens);
    const prefix = [
      "git",
      "--no-pager",
      "--no-optional-locks",
      ...SAFE_GIT_CONFIG_OVERRIDES.flatMap((value) => ["-c", value]),
    ];
    const subcommand = parsed.subcommand;
    if (!subcommand) return prefix.map(shellQuoteToken).join(" ");
    const args = tokens.slice(parsed.index + 1);
    const injectedFlags = (GIT_SUBCOMMAND_SAFE_FLAGS[subcommand] ?? []).filter(
      (flag) => !args.includes(flag),
    );
    return [...prefix, subcommand, ...injectedFlags, ...args].map(shellQuoteToken).join(" ");
  }

  function getBlockedGitReason(tokens: string[]): string | undefined {
    if (getExecutableName(tokens[0] ?? "") !== "git") return undefined;
    const parsed = getGitSubcommand(tokens);
    if (parsed.reason) return parsed.reason;
    if (parsed.subcommand === "help") {
      return `${roleLabel} blocks git help because it can execute configured help, man, or browser helpers.`;
    }
    const argumentReason = getUnsafeGitArgumentReason(tokens, parsed);
    if (argumentReason) return argumentReason;
    if (!parsed.subcommand) return undefined;
    if (parsed.subcommand === "branch") {
      if (!isSafeGitBranchCommand(tokens, parsed.index)) {
        return `${roleLabel} allows git branch only for read-only listing/show-current/contains/merged queries.`;
      }
      return undefined;
    }
    if (parsed.subcommand === "remote") {
      if (!isSafeGitRemoteCommand(tokens, parsed.index)) {
        return `${roleLabel} allows git remote only for read-only list or get-url queries.`;
      }
      return undefined;
    }
    if (!READ_ONLY_GIT_SUBCOMMANDS.has(parsed.subcommand)) {
      return `${roleLabel} blocks git ${parsed.subcommand}; only known read-only git subcommands are allowed.`;
    }
    return undefined;
  }

  function getGhCommand(tokens: string[]): { command?: string; subcommand?: string } {
    let index = 1;
    while (index < tokens.length) {
      const token = tokens[index];
      if (!token.startsWith("-")) break;
      if (GH_GLOBAL_OPTIONS_WITH_VALUE.has(token)) {
        index += 2;
        continue;
      }
      index += 1;
    }
    return { command: tokens[index]?.toLowerCase(), subcommand: tokens[index + 1]?.toLowerCase() };
  }

  function normalizeFlagValue(value: string | undefined): string | undefined {
    return value ? stripTokenQuotes(value).trim() : undefined;
  }

  function getBlockedGhApiReason(tokens: string[]): string | undefined {
    if (tokens.find((token) => token.toLowerCase() === "graphql")) {
      return `${roleLabel} blocks gh api graphql because it uses POST/body fields.`;
    }
    for (let index = 1; index < tokens.length; index += 1) {
      const token = tokens[index];
      const lowerToken = token.toLowerCase();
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
      if (token === "--cache" || lowerToken.startsWith("--cache=")) {
        return `${roleLabel} blocks gh api --cache because it writes local cache files.`;
      }

      let method: string | undefined;
      if (lowerToken === "-x" || lowerToken === "--method")
        method = normalizeFlagValue(tokens[index + 1]);
      else if (lowerToken.startsWith("-x") && token.length > 2)
        method = normalizeFlagValue(token.slice(2).replace(/^=/, ""));
      else if (lowerToken.startsWith("--method="))
        method = normalizeFlagValue(token.slice("--method=".length));
      if (method && MUTATING_GH_API_METHODS.has(method.toUpperCase())) {
        return `${roleLabel} allows read-only gh api calls only; mutating methods are blocked.`;
      }
    }
    return undefined;
  }

  function isReadOnlyGhCommand(
    command: string | undefined,
    subcommand: string | undefined,
  ): boolean {
    if (!command) return true;
    if (command === "api") return true;
    if (command === "search") return true;
    if (command === "repo") return subcommand === "view" || subcommand === "list";
    if (command === "pr")
      return (
        subcommand === "view" ||
        subcommand === "list" ||
        subcommand === "diff" ||
        subcommand === "status" ||
        subcommand === "checks"
      );
    if (command === "issue")
      return subcommand === "view" || subcommand === "list" || subcommand === "status";
    if (command === "release") return subcommand === "view" || subcommand === "list";
    if (command === "run") return subcommand === "view" || subcommand === "list";
    if (command === "workflow") return subcommand === "view" || subcommand === "list";
    if (command === "label") return subcommand === "list";
    if (command === "milestone") return subcommand === "list";
    return false;
  }

  function getBlockedGhReason(tokens: string[]): string | undefined {
    const { command, subcommand } = getGhCommand(tokens);
    if (
      command === "auth" &&
      subcommand &&
      ["login", "logout", "refresh", "setup-git", "token"].includes(subcommand)
    ) {
      return `${roleLabel} blocks gh auth commands and token inspection.`;
    }
    if (
      tokens.some((token) => {
        const lowerToken = token.toLowerCase();
        const cluster = /^-([a-z]{2,})(?:=|$)/i.exec(token);
        return (
          lowerToken === "--web" ||
          lowerToken === "-w" ||
          (cluster && cluster[1].toLowerCase().includes("w")) ||
          lowerToken.startsWith("--web=") ||
          lowerToken.startsWith("-w=")
        );
      })
    ) {
      return `${roleLabel} blocks gh --web because it can launch external browser helpers.`;
    }
    if (command === "api") {
      const apiReason = getBlockedGhApiReason(tokens);
      if (apiReason) return apiReason;
    }
    if (command && subcommand && MUTATING_GH_SUBCOMMANDS.get(command)?.includes(subcommand)) {
      return `${roleLabel} blocks mutating gh commands.`;
    }
    if (!isReadOnlyGhCommand(command, subcommand)) {
      return `${roleLabel} blocks gh ${[command, subcommand].filter(Boolean).join(" ")}; only known read-only gh commands are allowed.`;
    }
    return undefined;
  }

  function getBlockedBashReason(command: string): string | undefined {
    const trimmed = command.trim();
    if (!trimmed) return `${roleLabel} requires a non-empty command.`;
    if (/`|\$\(/.test(trimmed)) return `${roleLabel} blocks command substitution.`;
    const syntaxReason = getShellSyntaxReason(trimmed);
    if (syntaxReason) return syntaxReason;

    const tokens = tokenizeSegment(trimmed);
    if (tokens.length === 0) return `${roleLabel} requires a non-empty command.`;
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(tokens[0]))
      return `${roleLabel} blocks inline environment assignment.`;
    if (/[\\/]/.test(tokens[0])) {
      return `${roleLabel} requires direct git, gh, or pwd invocation without path-qualified executables.`;
    }

    const executable = getExecutableName(tokens[0]);
    if (!READ_ONLY_BASH_COMMANDS.has(executable)) {
      return `${roleLabel} blocks ${executable || "this command"}; use built-in read/grep/find/ls for local files or read-only git/gh inspection commands.`;
    }
    if (executable === "pwd") return getBlockedPwdReason(tokens);
    if (executable === "git") return getBlockedGitReason(tokens);
    if (executable === "gh") return getBlockedGhReason(tokens);
    return undefined;
  }
  return {
    getBlockedBashReason,
    buildSafeGitCommand,
    tokenizeSegment,
    getExecutableName,
  };
}
