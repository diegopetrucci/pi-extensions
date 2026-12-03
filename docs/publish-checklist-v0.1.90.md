# Publish checklist — v0.1.90

## Status and scope

**Unpublished candidate.** Preparation started 2026-12-03 from `d84e263` (`origin/main`) on `release/v0.1.90-prep`. Four packages are selected (`code-reviewer`, `contrarian`, `oracle`, and the umbrella root).

Proposed public title: **Pi 1.8.0 compatibility and GLM-5.4 model ladders**.

No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.89..d84e263`: only repository-owner commits plus The Last Harness co-author trailer, so no `## Contributors` section.

## Target package versions

- [ ] `@diegopetrucci/pi-code-reviewer@0.1.23`
- [ ] `@diegopetrucci/pi-contrarian@0.1.26`
- [ ] `@diegopetrucci/pi-oracle@0.1.41`
- [ ] `@diegopetrucci/pi-extensions@0.1.90`

## Validation evidence

- [x] `prepare-release --write` selected 4 packages.
- [x] Changelog placeholders replaced in each package CHANGELOG.md.
- [x] `npm ci` and `npm run preflight:install-state` passed.
- [x] `npm run ci` passed: 1,538 tests, **0 failed, 2 skipped**.
- [x] The `prepare-release` dry-run re-run reported the same 4 packages: changelog action `keep` for all, with 4 documents preserved.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed.
- [x] `git diff --check` passed.
- [x] No staged files.

## Agent-safe follow-up actions

- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.90 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.41"],["@diegopetrucci/pi-extensions","0.1.90"]] -->
