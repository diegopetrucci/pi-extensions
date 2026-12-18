# Publish checklist — v0.1.92

## Status and scope

**Not yet published.** Preparation started 2026-12-18 and was rebased onto `d3fd6a0` (`origin/main`) on `release/v0.1.92-prep`. Nine packages are selected (`agent-workflow-audit`, `code-reviewer`, `context-inspector`, `contrarian`, `fast`, `oracle`, `project-mcp-json`, `token-report`, and the umbrella root).

Public title: **GPT-6.3 Astra support and Pi 1.10.0 compatibility**.

The Pi development baseline is 1.10.0 (`docs/pi-1.10.0-validation.md`); no fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.91..d3fd6a0` found external contributor @bromoket (#263, `d3fd6a0`, co-authored trailer), credited in `## Contributors`; other commits are repository-owner commits plus The Last Harness co-author trailer.

## Target package versions

- [ ] `@diegopetrucci/pi-agent-workflow-audit@0.1.19`
- [ ] `@diegopetrucci/pi-code-reviewer@0.1.24`
- [ ] `@diegopetrucci/pi-context-inspector@0.1.21`
- [ ] `@diegopetrucci/pi-contrarian@0.1.27`
- [ ] `@diegopetrucci/pi-fast@0.1.15`
- [ ] `@diegopetrucci/pi-oracle@0.1.42`
- [ ] `@diegopetrucci/pi-project-mcp-json@0.1.6`
- [ ] `@diegopetrucci/pi-token-report@0.1.1`
- [ ] `@diegopetrucci/pi-extensions@0.1.92`

## Validation evidence

- [x] `prepare-release --write` selected 9 packages (re-run after the rebase reported the same 9).
- [x] Changelog placeholders replaced in each package CHANGELOG.md (no `TODO(changelog)` remains).
- [x] `npm ci` and `npm run preflight:install-state` passed (129 installed packages and 35 local package entries matched).
- [x] `npm run ci` passed: 1,633 tests, **0 failed, 2 skipped** (1,632 before #263 added a test); root `package.json` has `trustedDependencies: ["glimpseui"]`.
- [x] The `prepare-release` dry-run re-run reported the same 9 packages: changelog action `keep` for all, with 4 documents preserved.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists `@diegopetrucci/pi-agent-workflow-audit@0.1.19`, `@diegopetrucci/pi-code-reviewer@0.1.24`, `@diegopetrucci/pi-context-inspector@0.1.21`, `@diegopetrucci/pi-contrarian@0.1.27`, `@diegopetrucci/pi-fast@0.1.15`, `@diegopetrucci/pi-oracle@0.1.42`, `@diegopetrucci/pi-project-mcp-json@0.1.6`, `@diegopetrucci/pi-token-report@0.1.1` and `@diegopetrucci/pi-extensions@0.1.92`.
- [x] `git diff --check` passed.
- [x] No staged files.

## Agent-safe follow-up actions

- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.92 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.24"],["@diegopetrucci/pi-context-inspector","0.1.21"],["@diegopetrucci/pi-contrarian","0.1.27"],["@diegopetrucci/pi-fast","0.1.15"],["@diegopetrucci/pi-oracle","0.1.42"],["@diegopetrucci/pi-project-mcp-json","0.1.6"],["@diegopetrucci/pi-token-report","0.1.1"],["@diegopetrucci/pi-extensions","0.1.92"]] -->
