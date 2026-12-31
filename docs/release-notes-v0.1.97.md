# Release notes — v0.1.97

## Public title

**Security fix: repositories can no longer run commands through notify**

## Highlights

- **Security — update if you use `notify` or `brrr` ([#399](https://github.com/diegopetrucci/pi-extensions/pull/399)):** you are affected if you open a repository that contains a project `notify.json` or `brrr.json`. Pi trusts a folder without asking when it has no protected resources and no saved decision, so such a repository could run a shell command through `notify`'s `sound.command`, or redirect `brrr`'s webhook and receive the agent's answer.
  - **Breaking:** project `notify.json` and `brrr.json` are no longer read.
  - **What to do:** update, then move any project settings you want to keep to the global file, `~/.pi/agent/extensions/notify.json` or `brrr.json` by default.
- **`oracle` and `contrarian`:** when the session doesn't trust the project, the child `pi` is now started with `--no-approve`, including on model fallbacks ([#399](https://github.com/diegopetrucci/pi-extensions/pull/399)).
- **`dirty-repo-guard`:** its `git status` check no longer runs the repository's `fsmonitor` and `post-index-change` hooks. Git clean filters can still run ([#399](https://github.com/diegopetrucci/pi-extensions/pull/399)).
- **`notify`:** notifications show the session's name, or else the project folder's, and the start of the agent's answer ([#384](https://github.com/diegopetrucci/pi-extensions/pull/384)).
- **Subagents:** a reply still marked as pending or deferred is an error instead of a finished answer ([#370](https://github.com/diegopetrucci/pi-extensions/pull/370)).
- **`review`:** the fix loop stops with a warning on an incomplete reply ([#361](https://github.com/diegopetrucci/pi-extensions/pull/361), [#370](https://github.com/diegopetrucci/pi-extensions/pull/370)).
- **`dynamic-context-pruning`:** a failed or shorter read no longer causes an earlier, fuller one to be pruned ([#370](https://github.com/diegopetrucci/pi-extensions/pull/370)).
- **`token-report`:** better tool call pairing, cache-miss figures and tool token estimates ([#361](https://github.com/diegopetrucci/pi-extensions/pull/361), [#370](https://github.com/diegopetrucci/pi-extensions/pull/370), [#390](https://github.com/diegopetrucci/pi-extensions/pull/390)).
- **`minimal-footer`:** switching branches no longer leaves the old Git status and pull request number on screen ([#361](https://github.com/diegopetrucci/pi-extensions/pull/361)).
- **Everything else:** each package's `CHANGELOG.md` lists its own changes. The development baseline stays at Pi 1.12.0 (automated checks only; no fleet certification is claimed).

## Behavior changes

- Project `notify.json` and `brrr.json` are ignored, even in projects you trust.
- `notify`'s default title and body are no longer `Pi` and `Ready for input`. The answer can appear on your lock screen and in notification history; set `includeLastAssistantMessage` to `false` to keep it out. A `title` or `body` you set is still used, so remove them if you copied `notify.example.json` and want the new texts.
- `librarian` no longer adds your global `APPEND_SYSTEM.md` to its instructions.
- `/triage-comments` stops with an error when `gh` returns a different pull request number than you asked for, or a different host than the one in your URL.
- Model ids containing `/`, or ending like a thinking level, are looked up differently in `oracle`, `contrarian` and `librarian`.
- Subagent usage totals now include prompt-cache refresh requests.

## Scope

Prepared on `release/v0.1.97-prep` from `origin/main` at `0f306ac`, covering the changes since v0.1.96 (`9cceeab`) up to that commit, plus fixes made during prep. All 34 packages in the list below are selected; `illustrations-to-explain-things` is not. For `annotate-git-diff`, `annotate-last-message`, `confirm-destructive`, `context-cap`, `fast`, `git-footer`, `gnosis`, `inline-bash`, `permission-gate`, `project-mcp-json` and `todo` there are no user-facing changes, and `claude-fast` and `openai-fast` stay deprecated notices. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording.

Six regressions from [#370](https://github.com/diegopetrucci/pi-extensions/pull/370) were found and fixed during prep. They never shipped, so they are not listed as fixes.

## Packaging

- `@diegopetrucci/pi-agent-workflow-audit@0.1.23`
- `@diegopetrucci/pi-annotate-git-diff@0.1.21`
- `@diegopetrucci/pi-annotate-last-message@0.1.19`
- `@diegopetrucci/pi-brrr@0.1.20`
- `@diegopetrucci/pi-claude-fast@0.1.19`
- `@diegopetrucci/pi-code-reviewer@0.1.29`
- `@diegopetrucci/pi-confirm-destructive@0.1.19`
- `@diegopetrucci/pi-context-cap@0.1.20`
- `@diegopetrucci/pi-context-inspector@0.1.24`
- `@diegopetrucci/pi-contrarian@0.1.31`
- `@diegopetrucci/pi-developer@0.1.5`
- `@diegopetrucci/pi-diff-summarizer@0.1.6`
- `@diegopetrucci/pi-dirty-repo-guard@0.1.18`
- `@diegopetrucci/pi-fast@0.1.19`
- `@diegopetrucci/pi-git-footer@0.1.18`
- `@diegopetrucci/pi-gnosis@0.1.17`
- `@diegopetrucci/pi-inline-bash@0.1.20`
- `@diegopetrucci/pi-librarian@0.1.28`
- `@diegopetrucci/pi-minimal-footer@0.1.31`
- `@diegopetrucci/pi-notify@0.1.25`
- `@diegopetrucci/pi-openai-fast@0.1.21`
- `@diegopetrucci/pi-oracle@0.1.47`
- `@diegopetrucci/pi-permission-gate@0.1.25`
- `@diegopetrucci/pi-project-mcp-json@0.1.10`
- `@diegopetrucci/pi-quiet-tools@0.1.21`
- `@diegopetrucci/pi-repo-scout@0.1.6`
- `@diegopetrucci/pi-review@0.1.22`
- `@diegopetrucci/pi-test-runner@0.1.5`
- `@diegopetrucci/pi-todo@0.1.17`
- `@diegopetrucci/pi-token-report@0.1.4`
- `@diegopetrucci/pi-triage-comments@0.1.25`
- `@diegopetrucci/pi-web-scout@0.1.5`
- `pi-dynamic-context-pruning@0.1.21`
- `@diegopetrucci/pi-extensions@0.1.97`

## Validation

Recorded in `docs/publish-checklist-v0.1.97.md`.

## Contributor audit

Audit of `v0.1.96..HEAD`: no external contributors; the script exits 1 because `gordicorp@gmail.com` maps to no GitHub login, and the maintainer confirmed on 2026-12-27 that it is his. It is run again on the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.23"],["@diegopetrucci/pi-annotate-git-diff","0.1.21"],["@diegopetrucci/pi-annotate-last-message","0.1.19"],["@diegopetrucci/pi-brrr","0.1.20"],["@diegopetrucci/pi-claude-fast","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.29"],["@diegopetrucci/pi-confirm-destructive","0.1.19"],["@diegopetrucci/pi-context-cap","0.1.20"],["@diegopetrucci/pi-context-inspector","0.1.24"],["@diegopetrucci/pi-contrarian","0.1.31"],["@diegopetrucci/pi-developer","0.1.5"],["@diegopetrucci/pi-diff-summarizer","0.1.6"],["@diegopetrucci/pi-dirty-repo-guard","0.1.18"],["@diegopetrucci/pi-fast","0.1.19"],["@diegopetrucci/pi-git-footer","0.1.18"],["@diegopetrucci/pi-gnosis","0.1.17"],["@diegopetrucci/pi-inline-bash","0.1.20"],["@diegopetrucci/pi-librarian","0.1.28"],["@diegopetrucci/pi-minimal-footer","0.1.31"],["@diegopetrucci/pi-notify","0.1.25"],["@diegopetrucci/pi-openai-fast","0.1.21"],["@diegopetrucci/pi-oracle","0.1.47"],["@diegopetrucci/pi-permission-gate","0.1.25"],["@diegopetrucci/pi-project-mcp-json","0.1.10"],["@diegopetrucci/pi-quiet-tools","0.1.21"],["@diegopetrucci/pi-repo-scout","0.1.6"],["@diegopetrucci/pi-review","0.1.22"],["@diegopetrucci/pi-test-runner","0.1.5"],["@diegopetrucci/pi-todo","0.1.17"],["@diegopetrucci/pi-token-report","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.25"],["@diegopetrucci/pi-web-scout","0.1.5"],["pi-dynamic-context-pruning","0.1.21"],["@diegopetrucci/pi-extensions","0.1.97"]] -->
