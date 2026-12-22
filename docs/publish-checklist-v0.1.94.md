# Publish checklist — v0.1.94

## Status and scope

**Published on 2026-12-22** through the trusted `publish.yml` OIDC workflow (one run). All 14 packages are verified on npm; see the "Publication record" section below. Preparation is on `release/v0.1.94-prep` from `origin/main` at `8682109`. 14 packages are selected (13 extensions and the umbrella root), covering #271 (Pi 1.11.0 compatibility) and #272 (path-guard follow-up). `pi-token-report` is unchanged since v0.1.93 and is not selected, so the `pi-token-report` OIDC issue [#268](https://github.com/diegopetrucci/pi-extensions/issues/268) does not affect this release. #268 is closed: it was fixed on 2026-12-20 by re-creating the expired trusted publisher, but no OIDC publish has verified the fix yet.

Public title: **Pi 1.11.0 compatibility, Claude Opus 5.6 rankings, and hardened path guards**.

No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.93..8682109` (#269, #271, #272): only the repository owner (with a `Co-authored-by: The Last Harness` tool footer) plus bots (coderabbitai, chatgpt-codex-connector); `## Contributors` is omitted from the public body. Reaudit through the final tag before publication.

## Target package versions

- [x] `@diegopetrucci/pi-agent-workflow-audit@0.1.21`
- [x] `@diegopetrucci/pi-code-reviewer@0.1.26`
- [x] `@diegopetrucci/pi-contrarian@0.1.29`
- [x] `@diegopetrucci/pi-developer@0.1.3`
- [x] `@diegopetrucci/pi-diff-summarizer@0.1.3`
- [x] `@diegopetrucci/pi-fast@0.1.17`
- [x] `@diegopetrucci/pi-librarian@0.1.26`
- [x] `@diegopetrucci/pi-oracle@0.1.44`
- [x] `@diegopetrucci/pi-permission-gate@0.1.23`
- [x] `@diegopetrucci/pi-repo-scout@0.1.3`
- [x] `@diegopetrucci/pi-test-runner@0.1.3`
- [x] `@diegopetrucci/pi-triage-comments@0.1.22`
- [x] `@diegopetrucci/pi-web-scout@0.1.3`
- [x] `@diegopetrucci/pi-extensions@0.1.94`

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
- [x] Contributor audit reconfirmed through the final tag (no external contributors; `## Contributors` omitted). Re-audit of `v0.1.93..62c393e`: repository owner only, with the TLH co-author footer, plus bots.

Observed 2026-12-22 (~14:07Z) on Node 26.15.1.

## Agent-safe follow-up actions

- [x] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [x] tag the release outside this tool
- [x] push the branch and tag outside this tool
- [x] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [x] before dispatch, confirm on npmjs.com that each of the 14 selected packages' trusted publisher shows Active (`npm trust list` cannot show expiry, see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268)). Before dispatch, the maintainer was asked to confirm on npmjs.com that all 14 trusted publishers showed Active, and gave the go-ahead
- [x] with an explicit user release request, run `scripts/publish-release.mjs v0.1.94 --dry-run` and review the exact tag, body, package, and tarball evidence
- [x] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [x] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [x] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist. `diegopetrucci`, the sole maintainer and only configured reviewer, dispatched the run and approved the deployment (18:42:01 UTC on 2026-12-22) under the maintainer's explicit release authorization; `prevent_self_review` is off, required reviewers and the `main` deployment-branch restriction were enforced, and no bypass was used
- [x] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection (not needed; dispatch and approval were accepted)
- [x] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials (fully met: all 14 packages were published by the workflow through OIDC; agents ran no `npm publish` and used no tokens)
- [x] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

## Publication record

- **Preparation and tag:** prep PR [#273](https://github.com/diegopetrucci/pi-extensions/pull/273) merged as `62c393e` at 14:14:15 UTC. CI on the merge commit passed (Validate Node 22.19.0/24/26.15.1, CodeQL). CodeRabbit's check was cancelled because the PR merged before it finished; Codex reported no findings. Annotated tag `v0.1.94` (tag object `dc33fce`) was created on `62c393e` and pushed.
- **GitHub release:** [v0.1.94](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.94), titled "Pi 1.11.0 compatibility, Claude Opus 5.6 rankings, and hardened path guards", created at 2026-12-22T14:24:49Z, non-draft and latest. The body matches `docs/github-release-v0.1.94.md` apart from one trailing newline.
- **Dry-run:** the local `scripts/publish-release.mjs v0.1.94 --dry-run` passed on a detached checkout of the tag (Node 26.15.1, npm 11.21.3): 14 `publish`, tag `62c393e`, umbrella last. A repack of the tag with Node 24.11.1 and npm 11.17.0 (the CI toolchain) produced the reference shasums.
- **Run [51138928140](https://github.com/diegopetrucci/pi-extensions/actions/runs/51138928140):**
  - Dispatched by `diegopetrucci` from `main` at `62c393e` at 18:40:37 UTC, with `v0.1.94` in both fields.
  - Verify passed (18:40:43–18:41:11), with a plan of 14 `publish`. All 14 name/version/shasum/integrity entries, and their order, matched the reproduced evidence.
  - Self-approved by `diegopetrucci` at 18:42:01 UTC.
  - The publish job ran 18:42:04–19:17:49 UTC and published all 14 in order (`agent-workflow-audit@0.1.21` through `web-scout@0.1.3`), with the umbrella `pi-extensions@0.1.94` last. The job succeeded.
- **Post-publication verification** (after a 5-minute wait, observed 19:22:49–19:23:23 UTC on 2026-12-22):
  - All 14 `name@version` have `dist.shasum` and `dist.integrity` equal to the reproduced tarballs; `latest` points to the target version for all 14; provenance is present for 14 of 14.
  - A clean `npm install --ignore-scripts @diegopetrucci/pi-extensions@0.1.94` succeeded: `engines.node` is `>=22.19.0 <26 || >=26.15.1`, `pi.extensions` has 30 entries, and `trustedDependencies` is `["glimpseui"]`.
  - All 10 path-guard extensions ship `pi-tool-paths.ts` with the #272 symlink walk and the ambiguous-cwd check. `oracle` ranks `claude-opus-5-6`. `fast` does not allowlist Opus 5.6, and its README links #270.
  - `v0.1.94` is the latest GitHub release.
- **Follow-ups:**
  - [#268](https://github.com/diegopetrucci/pi-extensions/issues/268): `pi-token-report` was not in this release, so its re-created trusted publisher is still unverified by an OIDC publish.
  - The moderate transitive `semver` audit finding (dev-only, under `pi-coding-agent`) is unchanged.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.21"],["@diegopetrucci/pi-code-reviewer","0.1.26"],["@diegopetrucci/pi-contrarian","0.1.29"],["@diegopetrucci/pi-developer","0.1.3"],["@diegopetrucci/pi-diff-summarizer","0.1.3"],["@diegopetrucci/pi-fast","0.1.17"],["@diegopetrucci/pi-librarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.44"],["@diegopetrucci/pi-permission-gate","0.1.23"],["@diegopetrucci/pi-repo-scout","0.1.3"],["@diegopetrucci/pi-test-runner","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.22"],["@diegopetrucci/pi-web-scout","0.1.3"],["@diegopetrucci/pi-extensions","0.1.94"]] -->
