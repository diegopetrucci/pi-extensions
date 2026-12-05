# Publish checklist — v0.1.91

## Status and scope

**Published on 2026-12-05** through the trusted `publish.yml` OIDC workflow (`pi-token-report@0.1.0` was bootstrapped manually by the maintainer first). All 3 packages are verified on npm; see the "Publication record" section below. Preparation started 2026-12-03 from `0400700` (`origin/main`) on `release/v0.1.91-prep`. Three packages are selected (`agent-workflow-audit`, the new `token-report`, and the umbrella root).

Public title: **`/tokens` token-spend reports and audit spend tracking**.

No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.90..0400700`: only repository-owner commits plus The Last Harness co-author trailer, so no `## Contributors` section.

## Target package versions

- [x] `@diegopetrucci/pi-agent-workflow-audit@0.1.18`
- [x] `@diegopetrucci/pi-token-report@0.1.0` (first publication, manual bootstrap)
- [x] `@diegopetrucci/pi-extensions@0.1.91`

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

- [x] With explicit user approval, committed the preparation on `release/v0.1.91-prep`.
- [x] Opened and merged [#256](https://github.com/diegopetrucci/pi-extensions/pull/256) as `b3c6a1a`. CI passed (Validate Node 22.19.0/24/26, CodeQL) and Codex review reported no findings. CodeRabbit was rate-limited and did not review #256.
- [x] Annotated tag `v0.1.91` was created on `b3c6a1a` and pushed.
- [x] Created the non-draft, latest [GitHub release](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.91) titled "`/tokens` token-spend reports and audit spend tracking" with the `docs/github-release-v0.1.91.md` body. The body matches apart from one trailing newline. Body backup: `/tmp/v0191-body-backup.md`.

## Authorized trusted OIDC release actions

- [x] Human owner bootstraps `@diegopetrucci/pi-token-report@0.1.0` interactively and configures/verifies its npm trusted publisher (no agent-side publishing; done by the maintainer, see the publication record)
- [x] with an explicit user release request, run `scripts/publish-release.mjs v0.1.91 --dry-run` and review the exact tag, body, package, and tarball evidence
- [x] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [x] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [x] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist. `diegopetrucci`, the sole maintainer and only configured reviewer, both dispatched and approved this run under the maintainer's explicit release authorization; `prevent_self_review` is off, required reviewers and the `main` deployment-branch restriction were enforced, and no bypass was used
- [x] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection (not needed; dispatch and approval were accepted)
- [x] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [x] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

## Publication record

- **First publication of `@diegopetrucci/pi-token-report@0.1.0`** (2026-12-05): the maintainer published it interactively with `npm publish --ignore-scripts` from a clean detached checkout of `b3c6a1a` (Node 26.13.1, npm 11.20.0, 2FA). The registry shasum `29ef14408d2a41355582587a6bfcfc4f6ae164b4` equals the local pack of that checkout. There is no provenance, as expected for a manual first publish. The maintainer then configured the trusted publisher; `npm trust list` shows github, file `publish.yml`, repository `diegopetrucci/pi-extensions`, environment `npm-release`, permissions publish, stage publish, identical to `pi-agent-workflow-audit`'s. Agents did not run `npm publish` or use tokens.
- **Run [47513541548](https://github.com/diegopetrucci/pi-extensions/actions/runs/47513541548)** (2026-12-05, dispatched by `diegopetrucci` from `main` at `b3c6a1a` with `v0.1.91` in both fields):
  - The local `scripts/publish-release.mjs v0.1.91 --dry-run` (Node 26.13.1, npm 11.20.0) passed with 2 `publish` entries and 1 `skip` (`pi-token-report@0.1.0`).
  - The verify job passed (11:15:37–11:15:57 UTC) with the plan: `pi-agent-workflow-audit` 0.1.18 publish (79826a22…), `pi-token-report` 0.1.0 skip (200fe3ee…, the CI toolchain hash; the script's payload comparison matched the registry tarball, whose shasum differs because of the different packing toolchain), `pi-extensions` 0.1.91 publish (9abe7b9c…). A repack of the tag with Node 24.11.1 and npm 11.17.0 reproduced all 3 shasums. The maintainer's account approved the `npm-release` deployment (self-approval; see the checklist above) after that check.
  - The publish job ran 11:17:21–11:23:47 UTC and succeeded; it published `pi-agent-workflow-audit@0.1.18` and `pi-extensions@0.1.91` (umbrella last) and skipped `pi-token-report@0.1.0`. Publication was only through npm OIDC; no local `npm publish` or tokens were used by the workflow.
- **Post-publication verification** (after a 5-minute wait, observed 2026-12-05):
  - Both published versions have `dist.shasum` equal to the CI plan, `latest` points to each target version, and SLSA provenance attestations are present. `pi-token-report` `latest` is `0.1.0`.
  - A clean `npm install --ignore-scripts` of `@diegopetrucci/pi-extensions@0.1.91` succeeded. The installed package includes `extensions/token-report` (listed in `pi.extensions`) and `appendUsage` in `agent-workflow-audit`.
  - The public release body matches `docs/github-release-v0.1.91.md` apart from one trailing newline, and `v0.1.91` is the latest release.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.18"],["@diegopetrucci/pi-token-report","0.1.0"],["@diegopetrucci/pi-extensions","0.1.91"]] -->
