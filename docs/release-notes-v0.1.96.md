# Release notes — v0.1.96

## Public title

**Security fix for read-only subagents, and Node 24.24 or later**

## Highlights

- **Security — update if you use a read-only subagent ([#326](https://github.com/diegopetrucci/pi-extensions/pull/326)):** in `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments`, a crafted `gh` command could get a second command past the read-only bash guard, which then ran. Text the subagent reads could have led it to write one. The guard now passes on exactly the command it checked. It also keeps `git` and `gh` from running programs named in a repository's git configuration, and allows only GET and HEAD for `gh api`. `agent-workflow-audit` also allows only GET and HEAD now, and `librarian` catches write methods and fields it missed.
- **Node 22 and 25 are no longer supported:** every package now needs Node.js `^24.24.0 || >=26.15.1`. Earlier 24.x and 26.x versions lack [security](https://nodejs.org/en/blog/vulnerability/december-2026-security-releases) [fixes](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability). After upgrading Node, fully restart Pi, because `/reload` keeps the existing process's Node version.
- **Subagents finish properly:** an answer that was cut off, or that ends on a tool call, is now an error instead of a result ([#309](https://github.com/diegopetrucci/pi-extensions/pull/309), [#310](https://github.com/diegopetrucci/pi-extensions/pull/310)). In the nine that run inside Pi, turn and time limits cover the whole run, including setup and retries.
- **`annotate-git-diff`:** refreshing keeps your feedback, most Git errors and timeouts are shown instead of an empty review, and Cut and Paste no longer lose or misplace text ([#327](https://github.com/diegopetrucci/pi-extensions/pull/327) and others).
- **`review`:** a pull request URL from another repository is refused instead of checking out the wrong branch ([#304](https://github.com/diegopetrucci/pi-extensions/pull/304)).
- **`permission-gate`:** dangerous commands after an empty quoted argument are no longer missed ([#329](https://github.com/diegopetrucci/pi-extensions/pull/329)).
- **`dynamic-context-pruning`:** a result you restore stays restored ([#307](https://github.com/diegopetrucci/pi-extensions/pull/307)), and savings are counted once ([#344](https://github.com/diegopetrucci/pi-extensions/pull/344)).
- **Models:** `oracle`, `contrarian` and `code-reviewer` rank Claude Opus 5.6 above 5.5 on Bedrock, GitHub Copilot and Radius.
- **Everything else:** each package's `CHANGELOG.md` lists its own fixes. The development baseline moves to Pi 1.12.0 (automated checks only; no fleet certification is claimed).

## Behavior changes

- `git status` and `git diff` in the four read-only subagents no longer show uncommitted changes inside submodules.
- These subagents now refuse `git describe --dirty` and `--broken`, options that look into submodules, long `git cat-file` options and grouped `gh api` flags. They refuse `git` and `gh` when the git configuration can't be read or overridden safely, and no longer fetch missing objects in partial clones.
- `project-mcp-json` skips servers with an empty command or URL, or an invalid OAuth callback port, with a warning.
- `oracle` and `contrarian` stop working while their preferences file is unreadable or malformed, and say so. Before, they ignored it.
- `annotate-last-message` quotes the whole reply in its feedback, which uses more context for long replies.
- `/prune` no longer prunes by hand while pruning is off.

## Scope

Prepared on `release/v0.1.96-prep` from `origin/main` at `fa7b44c`, covering every change since v0.1.95 (`8eb99e2`). All 35 packages are selected, because each one's `engines.node` changed. For `confirm-destructive`, `inline-bash` and `notify` nothing else changes for users, and `claude-fast` and `openai-fast` stay deprecated notices. No fleet markers change and no fleet certification is claimed. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording.

## Packaging

- `@diegopetrucci/pi-agent-workflow-audit@0.1.22`
- `@diegopetrucci/pi-annotate-git-diff@0.1.20`
- `@diegopetrucci/pi-annotate-last-message@0.1.18`
- `@diegopetrucci/pi-brrr@0.1.19`
- `@diegopetrucci/pi-claude-fast@0.1.18`
- `@diegopetrucci/pi-code-reviewer@0.1.28`
- `@diegopetrucci/pi-confirm-destructive@0.1.18`
- `@diegopetrucci/pi-context-cap@0.1.19`
- `@diegopetrucci/pi-context-inspector@0.1.23`
- `@diegopetrucci/pi-contrarian@0.1.30`
- `@diegopetrucci/pi-developer@0.1.4`
- `@diegopetrucci/pi-diff-summarizer@0.1.5`
- `@diegopetrucci/pi-dirty-repo-guard@0.1.17`
- `@diegopetrucci/pi-fast@0.1.18`
- `@diegopetrucci/pi-git-footer@0.1.17`
- `@diegopetrucci/pi-gnosis@0.1.16`
- `@diegopetrucci/pi-illustrations-to-explain-things@0.1.13`
- `@diegopetrucci/pi-inline-bash@0.1.19`
- `@diegopetrucci/pi-librarian@0.1.27`
- `@diegopetrucci/pi-minimal-footer@0.1.30`
- `@diegopetrucci/pi-notify@0.1.24`
- `@diegopetrucci/pi-openai-fast@0.1.20`
- `@diegopetrucci/pi-oracle@0.1.46`
- `@diegopetrucci/pi-permission-gate@0.1.24`
- `@diegopetrucci/pi-project-mcp-json@0.1.9`
- `@diegopetrucci/pi-quiet-tools@0.1.20`
- `@diegopetrucci/pi-repo-scout@0.1.5`
- `@diegopetrucci/pi-review@0.1.21`
- `@diegopetrucci/pi-test-runner@0.1.4`
- `@diegopetrucci/pi-todo@0.1.16`
- `@diegopetrucci/pi-token-report@0.1.3`
- `@diegopetrucci/pi-triage-comments@0.1.24`
- `@diegopetrucci/pi-web-scout@0.1.4`
- `pi-dynamic-context-pruning@0.1.20`
- `@diegopetrucci/pi-extensions@0.1.96`

## Validation

Recorded in `docs/publish-checklist-v0.1.96.md`.

## Contributor audit

No external contributor is credited, so the public body omits `## Contributors`. Reaudit through the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.22"],["@diegopetrucci/pi-annotate-git-diff","0.1.20"],["@diegopetrucci/pi-annotate-last-message","0.1.18"],["@diegopetrucci/pi-brrr","0.1.19"],["@diegopetrucci/pi-claude-fast","0.1.18"],["@diegopetrucci/pi-code-reviewer","0.1.28"],["@diegopetrucci/pi-confirm-destructive","0.1.18"],["@diegopetrucci/pi-context-cap","0.1.19"],["@diegopetrucci/pi-context-inspector","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.30"],["@diegopetrucci/pi-developer","0.1.4"],["@diegopetrucci/pi-diff-summarizer","0.1.5"],["@diegopetrucci/pi-dirty-repo-guard","0.1.17"],["@diegopetrucci/pi-fast","0.1.18"],["@diegopetrucci/pi-git-footer","0.1.17"],["@diegopetrucci/pi-gnosis","0.1.16"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.13"],["@diegopetrucci/pi-inline-bash","0.1.19"],["@diegopetrucci/pi-librarian","0.1.27"],["@diegopetrucci/pi-minimal-footer","0.1.30"],["@diegopetrucci/pi-notify","0.1.24"],["@diegopetrucci/pi-openai-fast","0.1.20"],["@diegopetrucci/pi-oracle","0.1.46"],["@diegopetrucci/pi-permission-gate","0.1.24"],["@diegopetrucci/pi-project-mcp-json","0.1.9"],["@diegopetrucci/pi-quiet-tools","0.1.20"],["@diegopetrucci/pi-repo-scout","0.1.5"],["@diegopetrucci/pi-review","0.1.21"],["@diegopetrucci/pi-test-runner","0.1.4"],["@diegopetrucci/pi-todo","0.1.16"],["@diegopetrucci/pi-token-report","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.24"],["@diegopetrucci/pi-web-scout","0.1.4"],["pi-dynamic-context-pruning","0.1.20"],["@diegopetrucci/pi-extensions","0.1.96"]] -->
