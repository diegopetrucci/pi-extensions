# Release notes — v0.1.95

## Public title

**Load pi-mcp-adapter servers from .mcp.json**

## Highlights

- **`project-mcp-json` loads `pi-mcp-adapter` servers ([#283](https://github.com/diegopetrucci/pi-extensions/pull/283), closes [#282](https://github.com/diegopetrucci/pi-extensions/issues/282)):** `.mcp.json` entries written for `pi-mcp-adapter` now load instead of being rejected for unknown fields. `disabled: true` servers are not registered (`disabled: false` is ignored); `auth: "oauth"` and `auth: false` are accepted, and any other `auth` still skips the server with a warning. `lifecycle`, `idleTimeout`, `searchKeywords`, `debug`, `trace` and `directTools` are dropped, with one warning per loaded server that names the fields but never their values. `requestTimeoutMs` maps to `timeout` in seconds when it is a finite number above 0 and the entry has no `timeout`; otherwise it is dropped and named in the warning. Servers with `includeTools`, `excludeTools` or `approveTools` are still skipped with a warning, because these restrict tool access and cannot be applied (they are not translated, since dropping them would widen access).
- **Behavior change — servers that loaded before can stop loading:** a top-level `settings.approveTools` other than `false` or `[]` now skips **every** server in the `.mcp.json` file, with a single warning. Other top-level `settings` are ignored. If your `.mcp.json` sets `settings.approveTools` (for example for `pi-mcp-adapter`), its servers no longer load in Pi, because Pi cannot apply that approval and loading them would widen access. Removing the setting, or setting it to `false` or `[]`, lets them load again, but their tools then run without that approval.
- **Shared read-only bash guard ([#277](https://github.com/diegopetrucci/pi-extensions/pull/277)):** `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments` now take their read-only bash guard from one shared module instead of four copies. This is an internal refactor. Before releasing, the v0.1.94 guard and the current guard were run on the same 458 allowed and blocked `git`, `gh`, `pwd` and shell commands in each of the four packages, and the allow/block decision and the block message were identical in every case (0 differences). That shows no behavior change for those commands; it is not a proof for every possible command.
- **`oracle`:** README only. Removes a link to the provider matrix doc. No behavior change.
- **Umbrella:** `@diegopetrucci/pi-extensions@0.1.95` bundles the above. The development baseline stays Pi 1.11.0 (automated checks only; no fleet certification is claimed).

## Scope

Prepared on `release/v0.1.95-prep` from `origin/main` at `48b5df3`, covering #283 (`project-mcp-json`) and #277 (shared read-only bash guard). 7 packages are selected: 6 extensions plus the umbrella. The remaining changes since v0.1.94 are repo tooling, tests or docs ([#274](https://github.com/diegopetrucci/pi-extensions/pull/274), [#278](https://github.com/diegopetrucci/pi-extensions/pull/278), [#279](https://github.com/diegopetrucci/pi-extensions/pull/279), [#280](https://github.com/diegopetrucci/pi-extensions/pull/280), [#281](https://github.com/diegopetrucci/pi-extensions/pull/281), [#284](https://github.com/diegopetrucci/pi-extensions/pull/284), the v0.1.94 publication record [#275](https://github.com/diegopetrucci/pi-extensions/pull/275) and the `AGENTS.md` docs change [#276](https://github.com/diegopetrucci/pi-extensions/pull/276)) and are not user-facing features. `pi-token-report` is not selected. No fleet markers change and no fleet certification is claimed. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording.

## Packaging

- `@diegopetrucci/pi-code-reviewer@0.1.27`
- `@diegopetrucci/pi-diff-summarizer@0.1.4`
- `@diegopetrucci/pi-oracle@0.1.45`
- `@diegopetrucci/pi-project-mcp-json@0.1.8`
- `@diegopetrucci/pi-repo-scout@0.1.4`
- `@diegopetrucci/pi-triage-comments@0.1.23`
- `@diegopetrucci/pi-extensions@0.1.95`

## Validation

Recorded 2026-12-23 on Node 26.15.1:

- `npm run preflight:install-state` passed.
- `prepare-release --write` selected 7 packages.
- Guard comparison (#277): the v0.1.94 `extensions/<name>/index.ts` (with its `pi-tool-paths.ts`) was copied to a temp directory outside the repo and compared with the current guard on 458 commands for each of `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments`, including the corpus in `test/read-only-bash-parity.test.mjs`. 0 differences in decision or reason text.
- Contributor audit of `v0.1.94..HEAD` passed (see below).
- `npm run ci` passed: 1,881 tests, 1,879 passed, 0 failed, 2 skipped.
- `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists all 7 target versions.

## Contributor audit

`npm run release:contributors -- --from v0.1.94 --to HEAD docs/github-release-v0.1.95.md` passed. No external contributor is credited, so the public body omits `## Contributors`. Reaudit through the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.27"],["@diegopetrucci/pi-diff-summarizer","0.1.4"],["@diegopetrucci/pi-oracle","0.1.45"],["@diegopetrucci/pi-project-mcp-json","0.1.8"],["@diegopetrucci/pi-repo-scout","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.23"],["@diegopetrucci/pi-extensions","0.1.95"]] -->
