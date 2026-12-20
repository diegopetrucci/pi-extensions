# Publish checklist — v0.1.92

## Status and scope

**Partially published (8 of 9 packages on npm; the umbrella `@diegopetrucci/pi-extensions@0.1.92` was never published and is superseded by v0.1.93).** See the "Publication record" section below. Preparation started 2026-12-18 and was rebased onto `d3fd6a0` (`origin/main`) on `release/v0.1.92-prep`. Nine packages are selected (`agent-workflow-audit`, `code-reviewer`, `context-inspector`, `contrarian`, `fast`, `oracle`, `project-mcp-json`, `token-report`, and the umbrella root).

Public title: **GPT-6.3 Astra support and Pi 1.10.0 compatibility**.

The Pi development baseline is 1.10.0 (`docs/pi-1.10.0-validation.md`); no fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.91..d3fd6a0` found external contributor @bromoket (#263, `d3fd6a0`, co-authored trailer), credited in `## Contributors`; other commits are repository-owner commits plus The Last Harness co-author trailer.

## Target package versions

- [x] `@diegopetrucci/pi-agent-workflow-audit@0.1.19`
- [x] `@diegopetrucci/pi-code-reviewer@0.1.24`
- [x] `@diegopetrucci/pi-context-inspector@0.1.21`
- [x] `@diegopetrucci/pi-contrarian@0.1.27`
- [x] `@diegopetrucci/pi-fast@0.1.15`
- [x] `@diegopetrucci/pi-oracle@0.1.42`
- [x] `@diegopetrucci/pi-project-mcp-json@0.1.6`
- [x] `@diegopetrucci/pi-token-report@0.1.1` (hand-published by the maintainer)
- [ ] `@diegopetrucci/pi-extensions@0.1.92` (not published; superseded by v0.1.93)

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

- [x] With explicit user approval, committed the preparation on `release/v0.1.92-prep`.
- [x] Annotated tag `v0.1.92` was created on `a697ae6`.
- [x] Pushed the branch and tag.
- [x] Created the GitHub release (see the publication record).

## Authorized trusted OIDC release actions

- [x] with an explicit user release request, run `scripts/publish-release.mjs v0.1.92 --dry-run` and review the exact tag, body, package, and tarball evidence
- [x] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [x] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [x] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [x] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials (not met: the workflow published 7 packages, but `pi-token-report@0.1.1` was hand-published by the maintainer with 2FA after OIDC `ENEEDAUTH`; the umbrella was not published)
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification (deferred to the v0.1.93 record)

## Publication record

- **Prep PR [#265](https://github.com/diegopetrucci/pi-extensions/pull/265)** merged as `a697ae6`. CodeRabbit raised a tag-ordering comment; the answer was to tag the squash-merge commit. Annotated tag `v0.1.92` was created on `a697ae6`, and the GitHub release was created; its body matches `docs/github-release-v0.1.92.md` apart from one trailing newline.
- **Reproducibility:** a local dry-run on Node 26.15.1 / npm 11.21 produced different shasums than CI. A repack of the tag with Node 24.11.1 / npm 11.17.0 reproduced all 9 CI shasums.
- **Run 1 [50345429569](https://github.com/diegopetrucci/pi-extensions/actions/runs/50345429569)** (dispatched and `npm-release` deployment approved by `diegopetrucci` at 17:07 UTC on 2026-12-18; self-approval, `prevent_self_review` off, no bypass): published 7 packages between 17:11 and 17:25 UTC (`agent-workflow-audit@0.1.19`, `code-reviewer@0.1.24`, `context-inspector@0.1.21`, `contrarian@0.1.27`, `fast@0.1.15`, `oracle@0.1.42`, `project-mcp-json@0.1.6`). `pi-token-report@0.1.1` then failed with `ENEEDAUTH` at 17:25:55 UTC; the umbrella was not attempted. The maintainer confirmed `npm trust list` for `pi-token-report` matches the other packages (github, `publish.yml`, `diegopetrucci/pi-extensions`, `npm-release`, permissions publish, stage publish).
- **Run 2 [50356562185](https://github.com/diegopetrucci/pi-extensions/actions/runs/50356562185)** (plan: 7 skip / 2 publish; self-approved 18:06:31 UTC): `pi-token-report` failed with `ENEEDAUTH` again at 18:07:03 UTC; nothing was published.
- **Manual `pi-token-report@0.1.1`:** the architect packed `pi-token-report-0.1.1.tgz` from a clean `v0.1.92` checkout with Node 24.11.1 / npm 11.17.0 (sha1 `e5df187a80696a08146b05939970a90a09d70707`). The maintainer published it with 2FA on 2026-12-19 at about 09:54:42 UTC. npm printed `E409 Cannot publish over previously staged version`, but the registry shows 0.1.1 published at 09:54:42Z with matching shasum/integrity, published by `diegopetrucci`, `latest` = 0.1.1, with no provenance. `npm stage list` showed no staged versions (likely a retried PUT after success).
- **Run 3 [50473366046](https://github.com/diegopetrucci/pi-extensions/actions/runs/50473366046)** (dispatched from `main` at `e3c6782`): verify failed with "Current publishable content for @diegopetrucci/pi-agent-workflow-audit@0.1.19 does not match v0.1.92", because #266 (merged 2026-12-18 19:30 +0100, after the tag) changed `engines` in all packages. Nothing was published.
- **Outcome:** the umbrella `@diegopetrucci/pi-extensions@0.1.92` was never published and is superseded by v0.1.93; the npm umbrella `latest` remains 0.1.91. Post-publication verification for the 8 published packages is deferred to the v0.1.93 record.
- **Follow-ups:** diagnose the `pi-token-report` OIDC `ENEEDAUTH` ([#268](https://github.com/diegopetrucci/pi-extensions/issues/268)) and its unexplained `0.0.0-stage` version; avoid merging to `main` between tagging and publishing.
- **Superseded:** the 8 published v0.1.92 package versions were superseded in npm `latest` by [v0.1.93](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.93), and the umbrella shipped as `@diegopetrucci/pi-extensions@0.1.93`.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.24"],["@diegopetrucci/pi-context-inspector","0.1.21"],["@diegopetrucci/pi-contrarian","0.1.27"],["@diegopetrucci/pi-fast","0.1.15"],["@diegopetrucci/pi-oracle","0.1.42"],["@diegopetrucci/pi-project-mcp-json","0.1.6"],["@diegopetrucci/pi-token-report","0.1.1"],["@diegopetrucci/pi-extensions","0.1.92"]] -->
