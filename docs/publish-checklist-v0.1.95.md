# Publish checklist — v0.1.95

## Status and scope

**Published on 2026-12-23** through the trusted `publish.yml` OIDC workflow (one run). All 7 packages are verified on npm; see the "Publication record" section below. Preparation was on `release/v0.1.95-prep` from `origin/main` at `48b5df3`. 7 packages are selected (6 extensions and the umbrella root), covering #283 (`project-mcp-json` loads `pi-mcp-adapter` servers) and #277 (shared read-only bash guard). `pi-token-report` is not selected. No fleet markers change and no fleet certification is claimed.

Public title: **Load pi-mcp-adapter servers from .mcp.json**.

## Target package versions

- [x] `@diegopetrucci/pi-code-reviewer@0.1.27`
- [x] `@diegopetrucci/pi-diff-summarizer@0.1.4`
- [x] `@diegopetrucci/pi-oracle@0.1.45`
- [x] `@diegopetrucci/pi-project-mcp-json@0.1.8`
- [x] `@diegopetrucci/pi-repo-scout@0.1.4`
- [x] `@diegopetrucci/pi-triage-comments@0.1.23`
- [x] `@diegopetrucci/pi-extensions@0.1.95`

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

- [x] run `npm run release:contributors -- --from v0.1.94 --to HEAD "docs/github-release-v0.1.95.md"` and fix any missing credits before committing and tagging
- [x] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [x] tag the release outside this tool
- [x] push the branch and tag outside this tool
- [x] after tagging, re-run `npm run release:contributors -- --from v0.1.94 --to v0.1.95 "docs/github-release-v0.1.95.md"` as final verification before dispatching publish.yml
- [x] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] before dispatch, confirm on npmjs.com that each of the 7 selected packages' trusted publisher shows Active (`npm trust list` cannot show expiry, see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268)). **Not done:** the maintainer could not check npmjs.com at the time and explicitly chose to publish without it. All 7 OIDC publishes succeeded
- [x] with an explicit user release request, run `scripts/publish-release.mjs v0.1.95 --dry-run` and review the exact tag, body, package, and tarball evidence
- [x] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [x] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [x] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist. `diegopetrucci`, the sole maintainer and only configured reviewer, dispatched the run and approved the deployment (about 08:30:18 UTC on 2026-12-23) under the maintainer's explicit release authorization; required reviewers and the `main` deployment-branch restriction were enforced, and no bypass was used
- [x] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection (not needed; dispatch and approval were accepted)
- [x] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [x] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

## Publication record

- **Preparation and tag:** prep PR [#285](https://github.com/diegopetrucci/pi-extensions/pull/285) merged as `8eb99e2` at 08:00:05 UTC, with a tree identical to the PR head. CI on the merge commit passed (Validate Node 22.19.0/24/26.15.1, CodeQL). Annotated tag `v0.1.95` (tag object `3db9580`) was created on `8eb99e2` and pushed. The contributor check passed for `v0.1.94..v0.1.95`.
- **GitHub release:** [v0.1.95](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.95), titled "Load pi-mcp-adapter servers from .mcp.json", published at 2026-12-23T08:02:31Z, non-draft and latest. The body was created from `docs/github-release-v0.1.95.md`.
- **Dry-run:** the local `scripts/publish-release.mjs v0.1.95 --dry-run` passed at the tag commit (Node 26.15.1, npm 11.21.3): 7 `publish`, umbrella last. Its tarball hashes differed from the workflow's. A repeat with the workflow toolchain (Node 24.11.1, npm 11.17.0) matched the workflow plan exactly.
- **Run [51284012469](https://github.com/diegopetrucci/pi-extensions/actions/runs/51284012469):**
  - Dispatched by `diegopetrucci` from `main` at `8eb99e2` at 08:13 UTC, with `v0.1.95` in both fields.
  - Verify passed (08:13:26–08:13:52 UTC), with a plan of 7 `publish`. All 7 name/version/shasum/integrity entries, and their order, matched the reproduced evidence.
  - Self-approved by `diegopetrucci` at about 08:30:18 UTC.
  - The publish job ran 08:30:21–08:53:48 UTC and published all 7 in order, with the umbrella `pi-extensions@0.1.95` last. The job succeeded.
- **Post-publication verification** (after a 5-minute wait, observed 08:59:16–08:59:29 UTC on 2026-12-23):
  - All 7 `name@version` have `dist.shasum` and `dist.integrity` equal to the reproduced tarballs; `latest` points to the target version for all 7; provenance is present for 7 of 7.
  - A clean `npm install --ignore-scripts @diegopetrucci/pi-extensions@0.1.95` succeeded: `pi.extensions` has 30 entries, and all four guard packages ship `read-only-bash.ts`.
  - `v0.1.95` is the latest GitHub release.
- **Follow-ups:** `pi-token-report` was not in this release, so its re-created trusted publisher ([#268](https://github.com/diegopetrucci/pi-extensions/issues/268)) is still unverified by an OIDC publish.

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.27"],["@diegopetrucci/pi-diff-summarizer","0.1.4"],["@diegopetrucci/pi-oracle","0.1.45"],["@diegopetrucci/pi-project-mcp-json","0.1.8"],["@diegopetrucci/pi-repo-scout","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.23"],["@diegopetrucci/pi-extensions","0.1.95"]] -->
