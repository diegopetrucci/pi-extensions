# Publish checklist — v0.1.94

## Status and scope

**Prepared, not yet published.** Preparation is on `release/v0.1.94-prep` from `origin/main` at `8682109`. 14 packages are selected (13 extensions and the umbrella root), covering #271 (Pi 1.11.0 compatibility) and #272 (path-guard follow-up). `pi-token-report` is unchanged since v0.1.93 and is not selected, so the `pi-token-report` OIDC issue [#268](https://github.com/diegopetrucci/pi-extensions/issues/268) does not affect this release. #268 is closed: it was fixed on 2026-12-20 by re-creating the expired trusted publisher, but no OIDC publish has verified the fix yet.

Public title: **Pi 1.11.0 compatibility, Claude Opus 5.6 rankings, and hardened path guards**.

No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.93..8682109` (#269, #271, #272): only the repository owner (with a `Co-authored-by: The Last Harness` tool footer) plus bots (coderabbitai, chatgpt-codex-connector); `## Contributors` is omitted from the public body. Reaudit through the final tag before publication.

## Target package versions

- [ ] `@diegopetrucci/pi-agent-workflow-audit@0.1.21`
- [ ] `@diegopetrucci/pi-code-reviewer@0.1.26`
- [ ] `@diegopetrucci/pi-contrarian@0.1.29`
- [ ] `@diegopetrucci/pi-developer@0.1.3`
- [ ] `@diegopetrucci/pi-diff-summarizer@0.1.3`
- [ ] `@diegopetrucci/pi-fast@0.1.17`
- [ ] `@diegopetrucci/pi-librarian@0.1.26`
- [ ] `@diegopetrucci/pi-oracle@0.1.44`
- [ ] `@diegopetrucci/pi-permission-gate@0.1.23`
- [ ] `@diegopetrucci/pi-repo-scout@0.1.3`
- [ ] `@diegopetrucci/pi-test-runner@0.1.3`
- [ ] `@diegopetrucci/pi-triage-comments@0.1.22`
- [ ] `@diegopetrucci/pi-web-scout@0.1.3`
- [ ] `@diegopetrucci/pi-extensions@0.1.94`

## Validation evidence

- [x] `prepare-release --write` selected 14 packages.
- [x] Changelog placeholders replaced in all 14 CHANGELOG.md files.
- [x] `npm ci` and `npm run preflight:install-state` passed (129 installed packages and 35 local package entries matched).
- [x] `npm run ci` passed: 1,832 tests, **0 failed, 2 skipped**.
- [x] The `prepare-release` dry-run re-run reported the same 14 packages, changelog action `keep` for all 14, and 4 documents preserved.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists all 14 target versions.
- [x] `npm run format:check` and `git diff --check` passed.
- [x] No staged files.
- [x] The branch is current with `origin/main` (`8682109`).
- [ ] Contributor audit reconfirmed through the final tag (no external contributors; `## Contributors` omitted).

Observed 2026-12-22 (~14:07Z) on Node 26.15.1.

## Agent-safe follow-up actions

- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] before dispatch, confirm on npmjs.com that each of the 14 selected packages' trusted publisher shows Active (`npm trust list` cannot show expiry, see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268))
- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.94 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.21"],["@diegopetrucci/pi-code-reviewer","0.1.26"],["@diegopetrucci/pi-contrarian","0.1.29"],["@diegopetrucci/pi-developer","0.1.3"],["@diegopetrucci/pi-diff-summarizer","0.1.3"],["@diegopetrucci/pi-fast","0.1.17"],["@diegopetrucci/pi-librarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.44"],["@diegopetrucci/pi-permission-gate","0.1.23"],["@diegopetrucci/pi-repo-scout","0.1.3"],["@diegopetrucci/pi-test-runner","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.22"],["@diegopetrucci/pi-web-scout","0.1.3"],["@diegopetrucci/pi-extensions","0.1.94"]] -->
