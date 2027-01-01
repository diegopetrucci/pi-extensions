# pi-extensions

[![Total npm downloads](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fdiegopetrucci%2Fpi-extensions%2Fbadges%2Fnpm-downloads.json)](https://www.npmjs.com/~diegopetrucci)

A collection of [pi](https://pi.dev) agent extensions I made. (Btw, [I am also building my own harness on top of pi](https://github.com/diegopetrucci/the-last-harness). Have a look if that sounds interesting!)

### Subagents

- [`code-reviewer`](./extensions/code-reviewer): Adds a `code_reviewer` subagent tool with read-only built-in tools plus configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4) that reviews local changes for ticket fit, diff mismatches, correctness, security, simplicity, and validation gaps without implementing fixes, auto-selects a contrarian-style opposite-provider review model when available, and clamps requested thinking to the chosen model's capabilities.
- [`contrarian`](./extensions/contrarian): Adds a contrarian tool with read-only built-in tools plus configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4) that spins up an isolated subprocess to stress-test plans, designs, assumptions, bug hypotheses, and conclusions by steelmanning the strongest opposing case.
- [`developer`](./extensions/developer): Adds a `developer` subagent tool that implements one task in an isolated child agent using the current session model and thinking, with `read`, `write`, `edit`, `grep`, `find`, `ls`, unrestricted `bash`, and configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4); `write`/`edit` are limited to the checkout.
- [`diff-summarizer`](./extensions/diff-summarizer): Adds a read-only `diff_summarizer` subagent tool that summarizes a diff or the current local changes and highlights review risk using the current session model at `medium` thinking, with `read`, `grep`, `find`, `ls`, guarded read-only `bash` (direct `git`/`gh`/`pwd` only), and configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4).
- [`librarian`](./extensions/librarian): Adds a GitHub research scout with a local repo checkout cache disabled by default under the OS user cache directory, toggleable with `/librarian-cache`, configurable subagent model/thinking defaults via `/librarian-config`, cached repos expiring after 7 days of non-use, and configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4).
- [`oracle`](./extensions/oracle): Adds an Amp-style oracle tool with read-only built-in tools plus configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4) that auto-selects the strongest reasoning model on the current provider/subscription, supports persisted `/oracle` model/thinking defaults, requests xhigh reasoning by default and clamps to model capabilities, and shows live status while running.
- [`repo-scout`](./extensions/repo-scout): Adds a read-only `repo_scout` subagent tool that scans a repository and reports stack, conventions, commands, and hotspots using the current session model at `medium` thinking, with `read`, `grep`, `find`, `ls`, guarded read-only `bash` (direct `git`/`gh`/`pwd` only), and configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4).
- [`test-runner`](./extensions/test-runner): Adds a `test_runner` subagent tool that runs exact validation shell commands in order in an isolated child agent using the current session model at `low` thinking, stops at the first failure, and reports PASS/FAIL per step; tools are unrestricted `bash` and configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4).
- [`web-scout`](./extensions/web-scout): Adds a read-only `web_scout` subagent tool that researches a question on the web via the hosted Exa MCP endpoint (no API key required; optional `EXA_API_KEY` for higher limits) and returns citation-backed findings using the current session model at `medium` thinking, with `web_search`, `fetch_url` (http(s) only), `read`, `grep`, `find`, `ls`, and configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4).

### Providers

- [`fast`](./extensions/fast): Adds `/fast` for supported OpenAI, OpenAI Codex and Anthropic models. The session-only [`/ultrafast` toggle](./extensions/fast/README.md#ultrafast-support-initial-fail-closed) requires a supported model and an API key on OpenAI’s canonical Responses endpoint.

### UI

- [`git-footer`](./extensions/git-footer): Adds TLH-style git dirty counts, ahead/behind, and optional PR number to pi's built-in footer status area. This package is standalone-only and is not auto-loaded by the `@diegopetrucci/pi-extensions` collection package.
- [`minimal-footer`](./extensions/minimal-footer): Replaces pi's built-in footer with a minimal configurable two-line layout: branch plus cached git dirty/ahead/PR status and repo on the first line, context/model on the second, optional `DUMB ZONE`, optional `xp` marker, plus OpenAI Codex usage windows labeled from their reported durations.
- [`quiet-tools`](./extensions/quiet-tools): Always renders collapsed built-in tool rows and `mcp__*` rows as a one-line invocation plus an expand hint without changing model-visible tool results; inspect status with `/quiet-tools status`.

### / Slash commands

- [`agent-workflow-audit`](./extensions/agent-workflow-audit): Adds `/agent-workflow-audit`, which runs an isolated repo workflow audit subagent with configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4) and returns only the final distilled report to the main session. On Pi 1.8.0+, the audit's model spend is recorded via `pi.appendUsage` and included in session cost totals.
- [`annotate-git-diff`](./extensions/annotate-git-diff): Adds `/annotate-git-diff`, a native Glimpse UI where explicit Submit sends structured feedback to the agent and close recovery keeps an unsent draft in the editor.
- [`annotate-last-message`](./extensions/annotate-last-message): Adds `/annotate-last-message`, a native Glimpse UI for annotating the latest assistant reply and sending planning-oriented feedback directly to the agent.
- [`review`](./extensions/review): Adds `/review` and `/end-review` for interactive code reviews of local changes, commits, PRs, and selected paths.
- [`triage-comments`](./extensions/triage-comments): Adds `/triage-comments` and a `triage_comments` subagent tool with read-only built-in tools plus configured MCP tools (run without confirmation, may have side effects, Pi >=1.0.4) that can auto-detect the current branch's PR, filter resolved/outdated inline comments, classify selected review comments with evidence, and suggest handling options without implementing changes

### Context management

- [`context-cap`](./extensions/context-cap): Has pi compact above 400k context tokens on models with a larger window, so it avoids the `dumb zone`; toggle temporarily with `/context-cap`.
- [`context-inspector`](./extensions/context-inspector): Adds `/context`, a local self-contained HTML dashboard that breaks down where the current session context is going, with category overview, top offenders, and drilldown search.
- [`dynamic-context-pruning`](./extensions/dynamic-context-pruning): Automatically prunes duplicate tool results, stale errored inputs, and superseded file-op outputs from long sessions behind a cache-aware net-benefit gate, with a `/prune` picker and `/context-pruning` status/control commands.
- [`token-report`](./extensions/token-report): Analyzes session token spend and cost by model, tool (including nested tool-result spend), usage entry, and cache miss, counting every `usage` entry and tool-result `usage` so totals follow Pi's accounting on the active branch (Pi's `/session` totals also include sibling branches), with a `/tokens` command that generates a local HTML report and opens it in the TUI.

### Safety

- [`confirm-destructive`](./extensions/confirm-destructive): Confirms before destructive session actions like clear, switch, and fork.
- [`dirty-repo-guard`](./extensions/dirty-repo-guard): Prompts before new sessions, session switches, or forks when the current git repo has uncommitted changes.
- [`permission-gate`](./extensions/permission-gate): Prompts for confirmation before dangerous bash commands and protected `write`/`edit` targets like `.git`, `node_modules`, and secret-bearing `.env` files; rejects named `powershell` tool calls as unsupported.

### Quality of life

- [`brrr`](./extensions/brrr): Sends brrr push notifications when pi finishes an agent turn and is ready for input, with optional macOS idle gating.
- [`gnosis`](./extensions/gnosis): Exposes the `gn` repo-local knowledge base CLI as an agent tool for searching and recording durable project decisions, constraints, and intent.
- [`illustrations-to-explain-things`](./extensions/illustrations-to-explain-things): Adds a skill for generating clean, absurd Xiaohei-style article illustrations, shot lists, image edits, and visual metaphors.
- [`inline-bash`](./extensions/inline-bash): Expands `!{command}` snippets in user prompts by running them through bash before the prompt reaches the agent.
- [`notify`](./extensions/notify): Sends configurable terminal, desktop, bell, and sound notifications when pi finishes and is ready for input, with the session's name and the start of the answer, including tmux-aware terminal notifications.
- [`project-mcp-json`](./extensions/project-mcp-json): Reads a Claude Code-style `.mcp.json` from the project working directory and registers the configured MCP servers with pi via `pi.registerMcpServer`. Requires a trusted project and follows Pi's project trust semantics — run `/trust` in the project to enable loading.
- [`todo`](./extensions/todo): Adds a branch-aware `todo` tool for the agent and a `/todos` viewer for users..

### Deprecated

- [`claude-fast`](./extensions/claude-fast): Deprecated standalone leftover. It no longer changes provider requests; use [`fast`](./extensions/fast).
- [`openai-fast`](./extensions/openai-fast): Deprecated standalone leftover. It no longer changes provider requests; use [`fast`](./extensions/fast).

Packages except `illustrations-to-explain-things`, `claude-fast`, and `openai-fast` ship a `CHANGELOG.md` that Pi 1.5.0+ shows after an update.

## Install

Use [Node.js 24.24.0](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) or later in the 24.x line, or [Node.js 26.15.1](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability) or later.
If you're on Node 22 or 25, upgrade to a supported version. After upgrading Node, fully restart Pi before installing.
`/reload` refreshes extensions inside the existing process and keeps its Node version.

Full collection:

```bash
pi install npm:@diegopetrucci/pi-extensions
```

Or a specific extension:

```bash
pi install npm:@diegopetrucci/pi-quiet-tools
```

Then reload pi:

```text
/reload
```

## Development

From the repository root, `nvm install` selects the Node version pinned in `.nvmrc`. Other version managers can use any [supported Node version](#install). Install Git, ripgrep (`rg`) and `fd` (`fdfind` on Debian and Ubuntu), then run `npm ci`.

Run `npm run doctor` to check the installed packages and workspace links, Node version, command-line tools, piped subprocesses and a local TCP connection. Full validation runs this check first. If it reports a permissions error, use a test environment that allows child processes with pipes and connections to `127.0.0.1`.

For TypeScript edits, run `npm run typecheck:watch` in a separate terminal. It rechecks on save and keeps previous diagnostics visible. Press Ctrl-C to stop. For a single check that exits with a status code, run `npm run typecheck:incremental`.

Both commands use the same strict `tsconfig.json` as CI and keep separate caches under `node_modules/.cache/tsc/`. The first run after `npm ci` rebuilds each cache. Use `npm run typecheck` for the uncached check that runs in CI.

During development, `npm run test:affected` selects tests for staged, unstaged and untracked changes, including both sides of renames. A clean checkout runs no tests. Use `--list` to preview the selection and reasons without running checks.

```bash
npm run test:affected -- --list
npm run test:affected -- --base origin/main
npm run test:affected -- extensions/notify/notification-text.ts
```

`--base` adds committed changes since the merge base with the given ref. Explicit repo-relative files replace Git discovery, so you can focus on one edit in a busy checkout. Changed test files run directly. Extension code selects suites by name plus the cross-extension mappings in `scripts/test-affected.mjs`. Shared sources select all registered consumers. Run `npm run sync:shared` after editing canonical sources. Focused runs check for stale copies without writing them.

Changes to manifests, the lockfile, test helpers, deleted tests or other unmapped paths trigger full validation. Focused runs omit repository-wide checks such as type checking and tarball installation. Keep the cross-extension mappings current when adding suites.

`npm test` runs the offline tarball smoke test alongside the remaining tests. Each group prints its own summary. The command waits for both and fails if either fails. On a single CPU or with extra arguments such as `npm test -- --test-concurrency=2`, one Node runner handles the whole suite.

Local `npm test`, `npm run test:affected` and the test step of `npm run ci` show active files every five seconds, elapsed time and a summary. Failures include a stack and a command you can paste into a POSIX shell from the repo root. For nested failures the command runs the enclosing test so Node registers the failing subtest. For a worker crash it runs the whole file.

Each group prints the path to its full Node log under `node_modules/.cache/test-reports/`. Local runs prune logs older than seven days. With `CI=true` or extra Node options on `npm test`, Node handles console output directly. Use `npm test -- --test-reporter=spec` for verbose output.

Test fixture commands in `test/support/fixture-process.mjs` default to a 30-second timeout, or 60 seconds for npm. The Oracle and Contrarian chunk exchange has a five-second limit per child.

The smoke test freshly packs the collection and every workspace, then installs each in its own temporary directory. It reuses third-party archives from npm's local cache only after verifying their SHA-512 digests against `package-lock.json`. If an archive is missing or fails verification, the test packs the installed dependency offline. Run `npm ci` if an installed dependency is missing or its version differs from the lockfile.

Local `npm test` and `npm run test:affected` runs reuse compiled modules under `node_modules/.cache/node/`. This also applies to the test step of a local `npm run ci`. Each test file still runs in its own process by default. Node recompiles changed files and keeps separate caches per Node version. The first run after `npm ci` populates the cache and can take longer.

Temporary test files generate one-use entries, so the next run resets the current runtime's local cache once it exceeds 32,000 entries. Set `NODE_DISABLE_COMPILE_CACHE=1` to opt out or `NODE_COMPILE_CACHE` to manage your own cache directory. With `CI=true`, the runners leave cache configuration to the environment. Node test coverage and `NODE_V8_COVERAGE` runs disable the cache for test workers.

Run `npm run ci` for full validation. On macOS, worktrees and clones using this script share one slot per user account on the Mac. A waiting run checks its own files when it starts. Keep that checkout unchanged until it finishes. Admission order can vary.

Ctrl-C cancels a waiting or active run. After ten minutes waiting for a slot, the command exits with status 75 without running checks. The OS releases the lock when its last holder exits. Leave the lock file in place. Direct `npm test`, targeted checks and validation on other platforms run independently.

Run `npm run format` for the supported source and test files; CI runs `npm run format:check`.

For generated modules that import workspace dependencies, use `createModuleFixture(name, t)` from `test/support/module-fixture.mjs`. Each call creates a unique directory under `.test-tmp/`. Pass the test context for cleanup after that test, or omit it for modules shared until the test file finishes. Git, formatting, and TypeScript ignore this directory even if an interrupted run leaves files behind. Keep standalone package install tests in the system temp directory so they cannot resolve dependencies from the checkout.

The shared Glimpse implementation and declarations live in `shared/glimpse/`, the canonical git footer backend lives in `shared/footer/git-status.ts`, the canonical Pi path-resolution helpers live in `shared/pi-tool-paths/pi-tool-paths.ts`, and the canonical read-only bash guard lives in `shared/read-only-bash/read-only-bash.ts`. Edit canonical files only, then run `npm run sync:shared` to update the generated package-local copies. `npm run sync:shared:check` verifies that every allowlisted copy is present and current without writing; CI runs this check. To undo a canonical edit, restore the file under `shared/` and run the sync command again. To undo only generated output, restore the package-local copies without editing them directly. To reverse an extraction, restore each consumer's local implementation and imports first, keep the standalone generated files and manifest entries until no consumer imports them, then remove the allowlist entries and canonical source; do not leave a standalone package without its runtime source.
