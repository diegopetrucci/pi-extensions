# Publish checklist — v0.1.95

## Status and scope

**Prepared, not published.** Preparation is on `release/v0.1.95-prep` from `origin/main` at `48b5df3`. 7 packages are selected (6 extensions and the umbrella root), covering #283 (`project-mcp-json` loads `pi-mcp-adapter` servers) and #277 (shared read-only bash guard). `pi-token-report` is not selected. No fleet markers change and no fleet certification is claimed.

Public title: **Load pi-mcp-adapter servers from .mcp.json**.

## Target package versions

- [ ] `@diegopetrucci/pi-code-reviewer@0.1.27`
- [ ] `@diegopetrucci/pi-diff-summarizer@0.1.4`
- [ ] `@diegopetrucci/pi-oracle@0.1.45`
- [ ] `@diegopetrucci/pi-project-mcp-json@0.1.8`
- [ ] `@diegopetrucci/pi-repo-scout@0.1.4`
- [ ] `@diegopetrucci/pi-triage-comments@0.1.23`
- [ ] `@diegopetrucci/pi-extensions@0.1.95`

## Validation evidence

- [x] `prepare-release --write` selected 7 packages.
- [x] Changelog placeholders replaced in all 7 CHANGELOG.md files.
- [x] `npm run preflight:install-state` passed.
- [x] Guard comparison of v0.1.94 and current read-only bash guards: 458 commands in each of 4 packages, 0 differences.
- [x] Contributor audit of `v0.1.94..HEAD` passed (no external contributors; `## Contributors` omitted).
- [x] `npm ci` passed.
- [x] `npm run ci` passed: 1,881 tests, 1,879 passed, 0 failed, 2 skipped.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists all 7 target versions.
- [x] `npm run format:check` and `git diff --check` passed.
- [x] The branch is current with `origin/main` (`48b5df3`).
- [x] the `prepare-release` dry-run re-run reports the same 7 packages, changelog action `keep` for all 7, and 4 documents preserved
- [x] No staged files.

Observed 2026-12-23 on Node 26.15.1.


## Agent-safe follow-up actions

- [ ] run `npm run release:contributors -- --from v0.1.94 --to HEAD "docs/github-release-v0.1.95.md"` and fix any missing credits before committing and tagging
- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] after tagging, re-run `npm run release:contributors -- --from v0.1.94 --to v0.1.95 "docs/github-release-v0.1.95.md"` as final verification before dispatching publish.yml
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] before dispatch, confirm on npmjs.com that each of the 7 selected packages' trusted publisher shows Active (`npm trust list` cannot show expiry, see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268))
- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.95 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.27"],["@diegopetrucci/pi-diff-summarizer","0.1.4"],["@diegopetrucci/pi-oracle","0.1.45"],["@diegopetrucci/pi-project-mcp-json","0.1.8"],["@diegopetrucci/pi-repo-scout","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.23"],["@diegopetrucci/pi-extensions","0.1.95"]] -->
