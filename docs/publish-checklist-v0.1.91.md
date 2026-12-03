# Publish checklist — v0.1.91

## Status and scope

**Not yet published.** Preparation started 2026-12-03 from `0400700` (`origin/main`) on `release/v0.1.91-prep`. Three packages are selected (`agent-workflow-audit`, the new `token-report`, and the umbrella root).

Proposed public title: **`/tokens` token-spend reports and audit spend tracking**.

No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.90..0400700`: only repository-owner commits plus The Last Harness co-author trailer, so no `## Contributors` section; reaudit before publication.

**First-publication blocker:** `@diegopetrucci/pi-token-report` does not exist on npm yet. The human owner must bootstrap it interactively and configure its trusted publisher before the OIDC workflow can publish it (see `docs/release-notes-v0.1.91.md`).

## Target package versions

- [ ] `@diegopetrucci/pi-agent-workflow-audit@0.1.18`
- [ ] `@diegopetrucci/pi-token-report@0.1.0`
- [ ] `@diegopetrucci/pi-extensions@0.1.91`

## Validation evidence

- [x] `prepare-release --write` selected 3 packages.
- [x] Changelog placeholders replaced in each package CHANGELOG.md.
- [x] `npm ci` and `npm run preflight:install-state` passed.
- [x] `npm run ci` passed: 1,596 tests, **0 failed, 2 skipped**.
- [x] The `prepare-release` dry-run re-run reported the same 3 packages: changelog action `keep` for all, with 4 documents preserved.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists `@diegopetrucci/pi-agent-workflow-audit@0.1.18`, `@diegopetrucci/pi-token-report@0.1.0` and `@diegopetrucci/pi-extensions@0.1.91`.
- [x] `git diff --check` passed.
- [x] No staged files.

## Agent-safe follow-up actions

- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] Human owner bootstraps `@diegopetrucci/pi-token-report@0.1.0` interactively and configures/verifies its npm trusted publisher (no agent-side publishing)
- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.91 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.18"],["@diegopetrucci/pi-token-report","0.1.0"],["@diegopetrucci/pi-extensions","0.1.91"]] -->
