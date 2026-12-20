# Publish checklist — v0.1.93

## Status and scope

**Published on 2026-12-20** through the trusted `publish.yml` OIDC workflow (two runs; `pi-token-report@0.1.2` was hand-published by the maintainer because OIDC fails for that package, see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268)). All 35 packages are verified on npm; see the "Publication record" section below. Preparation started 2026-12-19 from `e3c6782` (`origin/main`) on `release/v0.1.93-prep`. 35 packages are selected (34 extensions and the umbrella root); the only change since `v0.1.92` is #266, which tightens every package's `engines.node` to `>=22.19.0 <26 || >=26.15.1`.

Public title: **Node 26 security requirement and the v0.1.92 umbrella**.

`@diegopetrucci/pi-extensions@0.1.92` was never published (see `docs/publish-checklist-v0.1.92.md`), so this umbrella release is the first to ship the v0.1.92 changes. Umbrella npm `latest` was 0.1.91 at preparation time. No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.92..e3c6782`: only the repository owner; `## Contributors` credits @bromoket for #263 since the umbrella ships it for the first time.

## Target package versions

- [x] `@diegopetrucci/pi-agent-workflow-audit@0.1.20`
- [x] `@diegopetrucci/pi-annotate-git-diff@0.1.19`
- [x] `@diegopetrucci/pi-annotate-last-message@0.1.17`
- [x] `@diegopetrucci/pi-brrr@0.1.18`
- [x] `@diegopetrucci/pi-claude-fast@0.1.17`
- [x] `@diegopetrucci/pi-code-reviewer@0.1.25`
- [x] `@diegopetrucci/pi-confirm-destructive@0.1.17`
- [x] `@diegopetrucci/pi-context-cap@0.1.18`
- [x] `@diegopetrucci/pi-context-inspector@0.1.22`
- [x] `@diegopetrucci/pi-contrarian@0.1.28`
- [x] `@diegopetrucci/pi-developer@0.1.2`
- [x] `@diegopetrucci/pi-diff-summarizer@0.1.2`
- [x] `@diegopetrucci/pi-dirty-repo-guard@0.1.16`
- [x] `@diegopetrucci/pi-fast@0.1.16`
- [x] `@diegopetrucci/pi-git-footer@0.1.16`
- [x] `@diegopetrucci/pi-gnosis@0.1.15`
- [x] `@diegopetrucci/pi-illustrations-to-explain-things@0.1.12`
- [x] `@diegopetrucci/pi-inline-bash@0.1.18`
- [x] `@diegopetrucci/pi-librarian@0.1.25`
- [x] `@diegopetrucci/pi-minimal-footer@0.1.29`
- [x] `@diegopetrucci/pi-notify@0.1.23`
- [x] `@diegopetrucci/pi-openai-fast@0.1.19`
- [x] `@diegopetrucci/pi-oracle@0.1.43`
- [x] `@diegopetrucci/pi-permission-gate@0.1.22`
- [x] `@diegopetrucci/pi-project-mcp-json@0.1.7`
- [x] `@diegopetrucci/pi-quiet-tools@0.1.19`
- [x] `@diegopetrucci/pi-repo-scout@0.1.2`
- [x] `@diegopetrucci/pi-review@0.1.20`
- [x] `@diegopetrucci/pi-test-runner@0.1.2`
- [x] `@diegopetrucci/pi-todo@0.1.15`
- [x] `@diegopetrucci/pi-token-report@0.1.2` (hand-published by the maintainer)
- [x] `@diegopetrucci/pi-triage-comments@0.1.21`
- [x] `@diegopetrucci/pi-web-scout@0.1.2`
- [x] `pi-dynamic-context-pruning@0.1.19`
- [x] `@diegopetrucci/pi-extensions@0.1.93`

## Validation evidence

- [x] `prepare-release --write` selected 35 packages.
- [x] Changelog placeholders replaced in each package CHANGELOG.md (32 changelogs; `claude-fast`, `illustrations-to-explain-things` and `openai-fast` have no changelog).
- [x] `npm ci` and `npm run preflight:install-state` passed (129 installed packages and 35 local package entries matched).
- [x] `npm run ci` passed: 1,633 tests, **0 failed, 2 skipped**.
- [x] The `prepare-release` dry-run re-run reported the same 35 packages: changelog action `keep` for 32 and `skip` for the 3 without changelogs, with 4 documents preserved.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists all 35 target versions.
- [x] `git diff --check` passed.
- [x] No staged files.
- [x] Branch is current with `origin/main` (`e3c6782`).

Observed 2026-12-19 (~13:17Z) on Node 26.15.1.

## Agent-safe follow-up actions

- [x] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [x] tag the release outside this tool
- [x] push the branch and tag outside this tool
- [x] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [x] with an explicit user release request, run `scripts/publish-release.mjs v0.1.93 --dry-run` and review the exact tag, body, package, and tarball evidence
- [x] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [x] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [x] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist. `diegopetrucci`, the sole maintainer and only configured reviewer, dispatched both runs and approved both deployments (run 1 at 19:30:05 UTC on 2026-12-19, run 2 at 08:52:34 UTC on 2026-12-20) under the maintainer's explicit release authorization; `prevent_self_review` is off, required reviewers and the `main` deployment-branch restriction were enforced, and no bypass was used
- [x] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection (not needed; dispatch and approval were accepted)
- [x] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials (partly met: the workflow published 34 packages through OIDC only, but the maintainer, not an agent, hand-published `pi-token-report@0.1.2` with 2FA, as with 0.1.0 and 0.1.1, because OIDC fails for that package with `ENEEDAUTH`, see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268); agents ran no `npm publish` and used no tokens)
- [x] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

## Publication record

- **Preparation and tag:** prep PR [#267](https://github.com/diegopetrucci/pi-extensions/pull/267) merged as `de1c881`. CI passed (Validate Node 22.19.0/24/26.15.1, CodeQL). Codex left a P1 comment objecting to a planned manual `pi-token-report` publication as contradicting the OIDC-only rule, so the maintainer chose to dispatch the workflow first and hand-publish only after the expected failure. Annotated tag `v0.1.93` was created on `de1c881` and pushed.
- **GitHub release:** created the non-draft, latest [GitHub release](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.93) titled "Node 26 security requirement and the v0.1.92 umbrella" at 2026-12-19T19:26:04Z. The body matches `docs/github-release-v0.1.93.md` apart from one trailing newline. The `v0.1.92` release body was edited to the updated `docs/github-release-v0.1.92.md` (also matching apart from a trailing newline; the previous body was backed up locally).
- **Dry-run:** the local `scripts/publish-release.mjs v0.1.93 --dry-run` (Node 26.15.1, npm 11.21) passed: 35 `publish`, tag `de1c881`, umbrella last. A repack of the tag with Node 24.11.1 and npm 11.17.0 reproduced all 35 CI plan shasums.
- **Run 1 [50529916833](https://github.com/diegopetrucci/pi-extensions/actions/runs/50529916833)** (dispatched by `diegopetrucci` from `main` at `de1c881` with `v0.1.93` in both fields): verify passed with a plan of 35 `publish`, and all 35 shasums matched the reproduced evidence. `diegopetrucci` approved the `npm-release` deployment at 19:30:05 UTC on 2026-12-19 (self-approval; `prevent_self_review` off, required reviewers and `main` branch restriction enforced, no bypass). It published 30 packages between 19:31 and 20:30:48 UTC (`agent-workflow-audit@0.1.20` through `todo@0.1.15`), then `pi-token-report@0.1.2` failed with `ENEEDAUTH` at 20:30:50 UTC. `triage-comments`, `web-scout`, `dynamic-context-pruning` and the umbrella were not attempted.
- **Manual `pi-token-report@0.1.2`:** the architect packed the tarball from the `v0.1.93` tag with Node 24.11.1 / npm 11.17.0 (sha1 `794e89498afa382226baa3503646ce3684b92545`). The maintainer published it with 2FA (browser auth). It was visible on the registry by 08:50:55 UTC on 2026-12-20 with matching shasum/integrity, `_npmUser` `diegopetrucci`, `latest` = 0.1.2, and no provenance. Agents did not run `npm publish` or use tokens.
- **Run 2 [50604070309](https://github.com/diegopetrucci/pi-extensions/actions/runs/50604070309)** (same inputs, `main` still at `de1c881`): plan 31 `skip` / 4 `publish`, all 35 shasums matched. Self-approved by `diegopetrucci` at 08:52:34 UTC on 2026-12-20. It published `triage-comments@0.1.21` (08:55:13), `web-scout@0.1.2` (08:56:49), `pi-dynamic-context-pruning@0.1.19` (08:59:11) and `pi-extensions@0.1.93` (09:03:33, umbrella last); the job succeeded.
- **Post-publication verification** (after a 5-minute wait, observed 09:08:57 UTC on 2026-12-20):
  - All 35 `name@version` have `dist.shasum` and `dist.integrity` equal to the reproduced tarballs, and `latest` points to the target version for all 35. Provenance is present for 34 of 35 (not `pi-token-report@0.1.2`, which was hand-published).
  - A clean `npm install --ignore-scripts @diegopetrucci/pi-extensions@0.1.93` succeeded: `engines.node` is `>=22.19.0 <26 || >=26.15.1`, `pi.extensions` has 30 entries, the fast list includes `gpt-6.3-astra`, and `trustedDependencies` is `["glimpseui"]`.
  - `v0.1.93` is the latest GitHub release.
- **Follow-ups:** issue [#268](https://github.com/diegopetrucci/pi-extensions/issues/268) tracks the `pi-token-report` OIDC `ENEEDAUTH` and its `0.0.0-stage` version. Resolve #268 before the next release that includes `pi-token-report`; until then that package cannot publish through OIDC, and any hand publish is a maintainer decision made at release time. Avoid merging to `main` between tagging and publishing (the v0.1.92 lesson).

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.20"],["@diegopetrucci/pi-annotate-git-diff","0.1.19"],["@diegopetrucci/pi-annotate-last-message","0.1.17"],["@diegopetrucci/pi-brrr","0.1.18"],["@diegopetrucci/pi-claude-fast","0.1.17"],["@diegopetrucci/pi-code-reviewer","0.1.25"],["@diegopetrucci/pi-confirm-destructive","0.1.17"],["@diegopetrucci/pi-context-cap","0.1.18"],["@diegopetrucci/pi-context-inspector","0.1.22"],["@diegopetrucci/pi-contrarian","0.1.28"],["@diegopetrucci/pi-developer","0.1.2"],["@diegopetrucci/pi-diff-summarizer","0.1.2"],["@diegopetrucci/pi-dirty-repo-guard","0.1.16"],["@diegopetrucci/pi-fast","0.1.16"],["@diegopetrucci/pi-git-footer","0.1.16"],["@diegopetrucci/pi-gnosis","0.1.15"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.12"],["@diegopetrucci/pi-inline-bash","0.1.18"],["@diegopetrucci/pi-librarian","0.1.25"],["@diegopetrucci/pi-minimal-footer","0.1.29"],["@diegopetrucci/pi-notify","0.1.23"],["@diegopetrucci/pi-openai-fast","0.1.19"],["@diegopetrucci/pi-oracle","0.1.43"],["@diegopetrucci/pi-permission-gate","0.1.22"],["@diegopetrucci/pi-project-mcp-json","0.1.7"],["@diegopetrucci/pi-quiet-tools","0.1.19"],["@diegopetrucci/pi-repo-scout","0.1.2"],["@diegopetrucci/pi-review","0.1.20"],["@diegopetrucci/pi-test-runner","0.1.2"],["@diegopetrucci/pi-todo","0.1.15"],["@diegopetrucci/pi-token-report","0.1.2"],["@diegopetrucci/pi-triage-comments","0.1.21"],["@diegopetrucci/pi-web-scout","0.1.2"],["pi-dynamic-context-pruning","0.1.19"],["@diegopetrucci/pi-extensions","0.1.93"]] -->
