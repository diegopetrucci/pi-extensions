# Publish checklist — v0.1.90

## Status and scope

**Published on 2026-12-03** through the trusted `publish.yml` OIDC workflow. All 4 packages are verified on npm; see the "Publication record" section below. Preparation started 2026-12-03 from `d84e263` (`origin/main`) on `release/v0.1.90-prep`. Four packages are selected (`code-reviewer`, `contrarian`, `oracle`, and the umbrella root).

Proposed public title: **Pi 1.8.0 compatibility and GLM-5.4 model ladders**.

No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.89..d84e263`: only repository-owner commits plus The Last Harness co-author trailer, so no `## Contributors` section.

## Target package versions

- [x] `@diegopetrucci/pi-code-reviewer@0.1.23`
- [x] `@diegopetrucci/pi-contrarian@0.1.26`
- [x] `@diegopetrucci/pi-oracle@0.1.41`
- [x] `@diegopetrucci/pi-extensions@0.1.90`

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

- [x] With explicit user approval, committed the preparation on `release/v0.1.90-prep`.
- [x] Opened and merged [#252](https://github.com/diegopetrucci/pi-extensions/pull/252) as `195d36f`. CI passed (Validate Node 22.19.0/24/26, CodeQL) and Codex review reported no findings. CodeRabbit was rate-limited and did not review #252; it reviewed #251 with no actionable comments.
- [x] Annotated tag `v0.1.90` was created on `195d36f` and pushed.
- [x] Created the non-draft, latest [GitHub release](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.90) titled "Pi 1.8.0 compatibility and GLM-5.4 model ladders" with the `docs/github-release-v0.1.90.md` body. The body matches apart from one trailing newline. Body backup: `/tmp/v0190-body-backup.md`.

## Authorized trusted OIDC release actions

- [x] with an explicit user release request, run `scripts/publish-release.mjs v0.1.90 --dry-run` and review the exact tag, body, package, and tarball evidence
- [x] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [x] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [x] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist. `diegopetrucci`, the sole maintainer and only configured reviewer, both dispatched and approved this run under the maintainer's explicit release authorization; `prevent_self_review` is off, required reviewers and the `main` deployment-branch restriction were enforced, and no bypass was used
- [x] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection (not needed; dispatch and approval were accepted)
- [x] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [x] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

## Publication record

- **Run [47157092852](https://github.com/diegopetrucci/pi-extensions/actions/runs/47157092852)** (2026-12-03, dispatched by `diegopetrucci` from `main` at `195d36f` with `v0.1.90` in both fields):
  - The local `scripts/publish-release.mjs v0.1.90 --dry-run` passed with 4 `publish` entries. Node 26.13.1 and npm 11.20.0 gave different tarball hashes.
  - The verify job passed (16:59:14–16:59:39 UTC) with 4 `publish` entries. A repack of the tag with Node 24.11.1 and npm 11.17.0 reproduced all 4 names, versions, actions and shasums from the CI plan (`code-reviewer` 4f507aa7…, `contrarian` 615a7bbc…, `oracle` a8b931de…, `pi-extensions` 54521b06…). The maintainer's account approved the `npm-release` deployment (self-approval; see the checklist above) after that check.
  - The publish job ran 17:00:10–17:10:02 UTC and succeeded; the 4 packages published in order from 17:00:36 (`pi-code-reviewer`) to 17:07:00 UTC (umbrella `pi-extensions` last). Publication was only through npm OIDC; no local `npm publish` or tokens were used.
- **Post-publication verification** (after a 5-minute wait, observed 2026-12-03):
  - All 4 `name@version` entries resolve with `dist.shasum` and `dist.integrity` equal to the CI plan, `latest` points to each target version, and SLSA provenance attestations are present.
  - A clean `npm install --ignore-scripts` of `@diegopetrucci/pi-extensions@0.1.90` succeeded. The installed code includes the `zai-org/GLM-5.4 ` oracle ladder entry and `zai-glm-5-4` in `code-reviewer`.
  - The public release body matches `docs/github-release-v0.1.90.md` apart from one trailing newline, and `v0.1.90` is the latest release.

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.41"],["@diegopetrucci/pi-extensions","0.1.90"]] -->
