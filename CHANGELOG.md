# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.97] - 2026-12-31

- **Security:** bundles a fix for `notify` and `brrr`. A repository that Pi trusted without asking could run a shell command through a project `notify.json`, or use a project `brrr.json` to send your notifications, including the agent's answer, to another webhook. Please update.
- **Breaking:** project `notify.json` and `brrr.json` are no longer read. Move any settings you want to keep to the global files, `~/.pi/agent/extensions/notify.json` and `brrr.json` by default.
- Bundles changes in other extensions, listed in their own changelogs. Among them: `oracle` and `contrarian` keep untrusted projects untrusted in their child `pi`, `dirty-repo-guard` no longer runs a repository's `fsmonitor` and `post-index-change` hooks (Git clean filters can still run), and notifications now show the session's name and the start of the answer. The answer can appear on your lock screen; set `includeLastAssistantMessage` to `false` to keep it out.
- The development baseline stays at Pi 1.12.0 (automated checks only; no fleet certification is claimed).

## [0.1.96] - 2026-12-27

- **Security:** bundles a fix for the read-only bash guard in `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments`: a crafted `gh` command could get a second command past it, which then ran. Related gaps are closed there and in `librarian` and `agent-workflow-audit`. Please update.
- Requires Node.js `^24.24.0 || >=26.15.1` in every package: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- Bundles fixes in nearly every extension, listed in their own changelogs. Among them: subagents report cut-off answers as errors and keep to one turn and time limit, `annotate-git-diff` keeps feedback on refresh and shows Git errors, `review` refuses pull request URLs from another repository, and `permission-gate` no longer misses commands after an empty argument.
- Refreshed `oracle`, `contrarian` and `code-reviewer` model ladders for Pi 1.12.0. The development baseline moves to Pi 1.12.0 (automated checks only; no fleet certification is claimed).

## [0.1.95] - 2026-12-23

- Bundles the v0.1.95 package updates: `project-mcp-json` now loads `pi-mcp-adapter` servers from `.mcp.json`, and the read-only bash guard in `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments` is now one shared module (internal refactor, no behavior change in the compared command set). **Heads-up:** a top-level `settings.approveTools` in `.mcp.json` other than `false` or `[]` now skips every server in the file, so servers in such files that loaded before no longer load.

## [0.1.94] - 2026-12-22

- Bundles the Pi 1.11.0 compatibility and path-guard updates in the packages listed in the v0.1.94 release notes: refreshed `oracle`, `contrarian` and `code-reviewer` model ladders (Claude Opus 5.6 and Sonnet 5.6 above their 5.5 counterparts, GPT-6.3 Astra above GPT-6.2 Astra on more providers, and Opus 5.6 as the top pick on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway`); hardened read-only path guards in `agent-workflow-audit`, `code-reviewer`, `diff-summarizer`, `librarian`, `repo-scout`, `triage-comments` and `web-scout`; `cwd` handling for `diff-summarizer`, `repo-scout`, `web-scout`, `developer` and `test-runner`; a write guard for `developer` that fails closed and blocks symlink escapes; and Pi 1.11 protected-path confirmation in `permission-gate`.
- The development baseline moves to Pi 1.11.0 (automated checks only; no fleet certification is claimed).

## [0.1.93] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1` in every package: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).
- First umbrella release to ship the v0.1.92 changes: `@diegopetrucci/pi-extensions@0.1.92` was never published, so `0.1.93` supersedes it. These changes are: Pi 1.10.0 development compatibility with GPT-6.3 Astra support (`fast`, and refreshed `oracle`, `contrarian`, and `code-reviewer` model ladders), double-Esc cancellation of a running `agent-workflow-audit`, a shell-free Windows report opener for `context-inspector` and `token-report`, `project-mcp-json` accepting Pi 1.8.0's per-server MCP `protocol` field, and a fix for Bun git installs so `glimpseui`'s postinstall runs (thanks @bromoket, #263).

## [0.1.92] - 2026-12-18

- Bundles the extension updates in this release: Pi 1.10.0 development compatibility with GPT-6.3 Astra support (`fast`, and refreshed `oracle`, `contrarian`, and `code-reviewer` model ladders), double-Esc cancellation of a running `agent-workflow-audit`, a shell-free Windows report opener for `context-inspector` and `token-report`, and `project-mcp-json` accepting Pi 1.8.0's per-server MCP `protocol` field.
- Fixes Bun git installs (`pi install git:github.com/diegopetrucci/pi-extensions`) so `glimpseui`'s postinstall native-host build runs like npm instead of being blocked.
- Development baseline moves to Pi 1.10.0 (automated checks only; no fleet certification claim).

## [0.1.91] - 2026-12-03

- Bundles the extension updates in this release: the new `token-report` extension (`/tokens` generates a private local HTML token-spend report for the current session branch) and `agent-workflow-audit` recording its audit child session's token spend in the parent session.

## [0.1.90] - 2026-12-03

- Bundles the extension updates in this release: Pi 1.8.0 development compatibility and refreshed `oracle`, `contrarian`, and `code-reviewer` model ladders (GLM-5.4 ranked directly above GLM-5.3 on more providers).

## [0.1.89] - 2026-11-27

- Bundles the extension updates in this release: Pi 1.7.0 support, permission-aware approval prompts (`permission-gate`, `dirty-repo-guard`, `confirm-destructive`), refreshed model preference ladders (`oracle`, `contrarian`, `code-reviewer`), `context-inspector` bash truncation reporting, and the `illustrations-to-explain-things` codemode image fallback.
- Development baseline moves to Pi 1.7.0 (automated checks only; no fleet certification claim).

## [0.1.88] - 2026-11-22

- Bundles the extension updates in this release: Pi 1.6.0 support, GPT-6.2 in `fast` and the model preference ladders (`oracle`, `contrarian`, `code-reviewer`), and `review` git timeout reporting.
- Development baseline moves to Pi 1.6.0 (automated checks only; no fleet certification claim).

## [0.1.87] - 2026-11-17

- Every extension package (except illustrations-to-explain-things, claude-fast and openai-fast) now ships a CHANGELOG.md, so Pi 1.5.0+ shows notes after an update.
- annotate-git-diff and review: git/gh commands time out (clipboard commands too, in annotate-git-diff); timeouts fail the review instead of hanging. review also no longer stops loop fixing after the first pass on Pi 1.5.x.
- project-mcp-json: servers with an invalid timeout or description are now skipped, with a warning in interactive sessions.
- oracle, contrarian, code-reviewer: model preference catalogs refreshed for Pi 1.5.2; oracle also keeps Sol pro/fast on xhigh and batch Sol aliases on high thinking.
- dynamic-context-pruning: code comment correction only.
