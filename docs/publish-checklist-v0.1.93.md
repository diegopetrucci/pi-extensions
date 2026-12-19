# Publish checklist — v0.1.93

## Status and scope

**Not yet published.** Preparation started 2026-12-19 from `e3c6782` (`origin/main`) on `release/v0.1.93-prep`. 35 packages are selected (34 extensions and the umbrella root); the only change since `v0.1.92` is #266, which tightens every package's `engines.node` to `>=22.19.0 <26 || >=26.15.1`.

Public title: **Node 26 security requirement and the v0.1.92 umbrella**.

`@diegopetrucci/pi-extensions@0.1.92` was never published (see `docs/publish-checklist-v0.1.92.md`), so this umbrella release is the first to ship the v0.1.92 changes. Umbrella npm `latest` is still 0.1.91. No fleet markers change and no fleet certification is claimed. Contributor audit of `v0.1.92..e3c6782`: only the repository owner; `## Contributors` credits @bromoket for #263 since the umbrella ships it for the first time.

**Planned:** `@diegopetrucci/pi-token-report@0.1.2` is expected to be hand-published by the maintainer from the `v0.1.93` tag before the workflow is dispatched, because OIDC publishing returns `ENEEDAUTH` for that package (cause unresolved; the package has an unexplained `0.0.0-stage` version from 2026-12-05).

## Target package versions

- [ ] `@diegopetrucci/pi-agent-workflow-audit@0.1.20`
- [ ] `@diegopetrucci/pi-annotate-git-diff@0.1.19`
- [ ] `@diegopetrucci/pi-annotate-last-message@0.1.17`
- [ ] `@diegopetrucci/pi-brrr@0.1.18`
- [ ] `@diegopetrucci/pi-claude-fast@0.1.17`
- [ ] `@diegopetrucci/pi-code-reviewer@0.1.25`
- [ ] `@diegopetrucci/pi-confirm-destructive@0.1.17`
- [ ] `@diegopetrucci/pi-context-cap@0.1.18`
- [ ] `@diegopetrucci/pi-context-inspector@0.1.22`
- [ ] `@diegopetrucci/pi-contrarian@0.1.28`
- [ ] `@diegopetrucci/pi-developer@0.1.2`
- [ ] `@diegopetrucci/pi-diff-summarizer@0.1.2`
- [ ] `@diegopetrucci/pi-dirty-repo-guard@0.1.16`
- [ ] `@diegopetrucci/pi-fast@0.1.16`
- [ ] `@diegopetrucci/pi-git-footer@0.1.16`
- [ ] `@diegopetrucci/pi-gnosis@0.1.15`
- [ ] `@diegopetrucci/pi-illustrations-to-explain-things@0.1.12`
- [ ] `@diegopetrucci/pi-inline-bash@0.1.18`
- [ ] `@diegopetrucci/pi-librarian@0.1.25`
- [ ] `@diegopetrucci/pi-minimal-footer@0.1.29`
- [ ] `@diegopetrucci/pi-notify@0.1.23`
- [ ] `@diegopetrucci/pi-openai-fast@0.1.19`
- [ ] `@diegopetrucci/pi-oracle@0.1.43`
- [ ] `@diegopetrucci/pi-permission-gate@0.1.22`
- [ ] `@diegopetrucci/pi-project-mcp-json@0.1.7`
- [ ] `@diegopetrucci/pi-quiet-tools@0.1.19`
- [ ] `@diegopetrucci/pi-repo-scout@0.1.2`
- [ ] `@diegopetrucci/pi-review@0.1.20`
- [ ] `@diegopetrucci/pi-test-runner@0.1.2`
- [ ] `@diegopetrucci/pi-todo@0.1.15`
- [ ] `@diegopetrucci/pi-token-report@0.1.2`
- [ ] `@diegopetrucci/pi-triage-comments@0.1.21`
- [ ] `@diegopetrucci/pi-web-scout@0.1.2`
- [ ] `pi-dynamic-context-pruning@0.1.19`
- [ ] `@diegopetrucci/pi-extensions@0.1.93`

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

- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.93 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.20"],["@diegopetrucci/pi-annotate-git-diff","0.1.19"],["@diegopetrucci/pi-annotate-last-message","0.1.17"],["@diegopetrucci/pi-brrr","0.1.18"],["@diegopetrucci/pi-claude-fast","0.1.17"],["@diegopetrucci/pi-code-reviewer","0.1.25"],["@diegopetrucci/pi-confirm-destructive","0.1.17"],["@diegopetrucci/pi-context-cap","0.1.18"],["@diegopetrucci/pi-context-inspector","0.1.22"],["@diegopetrucci/pi-contrarian","0.1.28"],["@diegopetrucci/pi-developer","0.1.2"],["@diegopetrucci/pi-diff-summarizer","0.1.2"],["@diegopetrucci/pi-dirty-repo-guard","0.1.16"],["@diegopetrucci/pi-fast","0.1.16"],["@diegopetrucci/pi-git-footer","0.1.16"],["@diegopetrucci/pi-gnosis","0.1.15"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.12"],["@diegopetrucci/pi-inline-bash","0.1.18"],["@diegopetrucci/pi-librarian","0.1.25"],["@diegopetrucci/pi-minimal-footer","0.1.29"],["@diegopetrucci/pi-notify","0.1.23"],["@diegopetrucci/pi-openai-fast","0.1.19"],["@diegopetrucci/pi-oracle","0.1.43"],["@diegopetrucci/pi-permission-gate","0.1.22"],["@diegopetrucci/pi-project-mcp-json","0.1.7"],["@diegopetrucci/pi-quiet-tools","0.1.19"],["@diegopetrucci/pi-repo-scout","0.1.2"],["@diegopetrucci/pi-review","0.1.20"],["@diegopetrucci/pi-test-runner","0.1.2"],["@diegopetrucci/pi-todo","0.1.15"],["@diegopetrucci/pi-token-report","0.1.2"],["@diegopetrucci/pi-triage-comments","0.1.21"],["@diegopetrucci/pi-web-scout","0.1.2"],["pi-dynamic-context-pruning","0.1.19"],["@diegopetrucci/pi-extensions","0.1.93"]] -->
