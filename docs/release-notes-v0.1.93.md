# Release notes — v0.1.93

## Public title

**Node 26 security requirement and the v0.1.92 umbrella**

## Highlights

- **Node 26 security requirement:** Node 26 before 26.15.1 has a critical JSON parser vulnerability ([Node.js advisory](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)). Every package's `engines.node` is now `>=22.19.0 <26 || >=26.15.1`; Node 22.19+ and below 26 remain supported and Node 26 requires 26.15.1+. Node 26 users must update Node and fully restart Pi; `/reload` keeps the existing process's Node version. The README install section says so, and CI uses the patched runtime ([#266](https://github.com/diegopetrucci/pi-extensions/pull/266)).
- **The umbrella ships v0.1.92's changes:** `@diegopetrucci/pi-extensions@0.1.92` was never published (see below), so `0.1.93` is the first umbrella release containing GPT-6.3 Astra in `fast` and the `oracle`/`contrarian`/`code-reviewer` ladders with Pi 1.10.0 development compatibility, `agent-workflow-audit` double-Esc cancel, the shell-free Windows report opener for `context-inspector`/`token-report`, the `project-mcp-json` MCP `protocol` field, and the Bun git-install `glimpseui` fix ([#263](https://github.com/diegopetrucci/pi-extensions/pull/263), @bromoket).

## Why the v0.1.92 umbrella was skipped

Eight of the nine v0.1.92 packages were published to npm (seven via the `publish.yml` OIDC workflow; `pi-token-report@0.1.1` was hand-published by the maintainer with 2FA after the workflow hit `ENEEDAUTH` for that package twice). The umbrella `@diegopetrucci/pi-extensions@0.1.92` was not: #266 merged to `main` after the `v0.1.92` tag, so the workflow's content check refused to publish from `main`, and the `npm-release` environment deploys only from `main`. The decision is to skip umbrella 0.1.92 and ship v0.1.93. The umbrella's npm `latest` remains 0.1.91 until v0.1.93 publishes. See `docs/publish-checklist-v0.1.92.md` for the full record.

## Scope

Prepared 2026-12-19 on `release/v0.1.93-prep` from `origin/main` at `e3c6782`; the only commit since `v0.1.92` (`a697ae6`) is #266. All 35 packages are bumped (34 extensions plus the umbrella) because every `package.json` `engines` field changed. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording. No fleet markers change and no fleet certification is claimed. `pi-token-report@0.1.2` is expected to be hand-published by the maintainer before the workflow dispatch; see the publish checklist.

## Packaging

- `@diegopetrucci/pi-agent-workflow-audit@0.1.20`
- `@diegopetrucci/pi-annotate-git-diff@0.1.19`
- `@diegopetrucci/pi-annotate-last-message@0.1.17`
- `@diegopetrucci/pi-brrr@0.1.18`
- `@diegopetrucci/pi-claude-fast@0.1.17`
- `@diegopetrucci/pi-code-reviewer@0.1.25`
- `@diegopetrucci/pi-confirm-destructive@0.1.17`
- `@diegopetrucci/pi-context-cap@0.1.18`
- `@diegopetrucci/pi-context-inspector@0.1.22`
- `@diegopetrucci/pi-contrarian@0.1.28`
- `@diegopetrucci/pi-developer@0.1.2`
- `@diegopetrucci/pi-diff-summarizer@0.1.2`
- `@diegopetrucci/pi-dirty-repo-guard@0.1.16`
- `@diegopetrucci/pi-fast@0.1.16`
- `@diegopetrucci/pi-git-footer@0.1.16`
- `@diegopetrucci/pi-gnosis@0.1.15`
- `@diegopetrucci/pi-illustrations-to-explain-things@0.1.12`
- `@diegopetrucci/pi-inline-bash@0.1.18`
- `@diegopetrucci/pi-librarian@0.1.25`
- `@diegopetrucci/pi-minimal-footer@0.1.29`
- `@diegopetrucci/pi-notify@0.1.23`
- `@diegopetrucci/pi-openai-fast@0.1.19`
- `@diegopetrucci/pi-oracle@0.1.43`
- `@diegopetrucci/pi-permission-gate@0.1.22`
- `@diegopetrucci/pi-project-mcp-json@0.1.7`
- `@diegopetrucci/pi-quiet-tools@0.1.19`
- `@diegopetrucci/pi-repo-scout@0.1.2`
- `@diegopetrucci/pi-review@0.1.20`
- `@diegopetrucci/pi-test-runner@0.1.2`
- `@diegopetrucci/pi-todo@0.1.15`
- `@diegopetrucci/pi-token-report@0.1.2`
- `@diegopetrucci/pi-triage-comments@0.1.21`
- `@diegopetrucci/pi-web-scout@0.1.2`
- `pi-dynamic-context-pruning@0.1.19`
- `@diegopetrucci/pi-extensions@0.1.93`

## Validation

Observed 2026-12-19 (~13:17Z) on Node 26.15.1: `prepare-release --write` selected 35 packages and replaced the changelog placeholders (32 changelogs; `claude-fast`, `illustrations-to-explain-things` and `openai-fast` have no changelog). `npm ci` and `npm run preflight:install-state` passed (129 installed packages and 35 local package entries matched). `npm run ci` passed with 1,633 tests (0 failed, 2 skipped). The `prepare-release` dry-run re-run reported the same 35 packages with changelog action `keep` for 32 and `skip` for the 3 without changelogs, and 4 documents preserved. `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists all 35 target versions. `git diff --check` passed, no files are staged, and the branch is current with `origin/main` (`e3c6782`).

## Contributor audit

The range `v0.1.92..e3c6782` contains only #266, a repository-owner commit; no external contributor and no bots are credited for it. The public body's `## Contributors` section credits [@bromoket](https://github.com/bromoket) for #263 (Bun git-install fix) because the umbrella ships it for the first time in this release. Reaudit through the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.20"],["@diegopetrucci/pi-annotate-git-diff","0.1.19"],["@diegopetrucci/pi-annotate-last-message","0.1.17"],["@diegopetrucci/pi-brrr","0.1.18"],["@diegopetrucci/pi-claude-fast","0.1.17"],["@diegopetrucci/pi-code-reviewer","0.1.25"],["@diegopetrucci/pi-confirm-destructive","0.1.17"],["@diegopetrucci/pi-context-cap","0.1.18"],["@diegopetrucci/pi-context-inspector","0.1.22"],["@diegopetrucci/pi-contrarian","0.1.28"],["@diegopetrucci/pi-developer","0.1.2"],["@diegopetrucci/pi-diff-summarizer","0.1.2"],["@diegopetrucci/pi-dirty-repo-guard","0.1.16"],["@diegopetrucci/pi-fast","0.1.16"],["@diegopetrucci/pi-git-footer","0.1.16"],["@diegopetrucci/pi-gnosis","0.1.15"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.12"],["@diegopetrucci/pi-inline-bash","0.1.18"],["@diegopetrucci/pi-librarian","0.1.25"],["@diegopetrucci/pi-minimal-footer","0.1.29"],["@diegopetrucci/pi-notify","0.1.23"],["@diegopetrucci/pi-openai-fast","0.1.19"],["@diegopetrucci/pi-oracle","0.1.43"],["@diegopetrucci/pi-permission-gate","0.1.22"],["@diegopetrucci/pi-project-mcp-json","0.1.7"],["@diegopetrucci/pi-quiet-tools","0.1.19"],["@diegopetrucci/pi-repo-scout","0.1.2"],["@diegopetrucci/pi-review","0.1.20"],["@diegopetrucci/pi-test-runner","0.1.2"],["@diegopetrucci/pi-todo","0.1.15"],["@diegopetrucci/pi-token-report","0.1.2"],["@diegopetrucci/pi-triage-comments","0.1.21"],["@diegopetrucci/pi-web-scout","0.1.2"],["pi-dynamic-context-pruning","0.1.19"],["@diegopetrucci/pi-extensions","0.1.93"]] -->
