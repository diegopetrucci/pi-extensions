# Publish checklist — v0.1.97

## Status and scope

Prepared on `release/v0.1.97-prep` from `origin/main` at `0f306ac`. Not committed, tagged or published. All 34 packages are selected (33 extensions and the umbrella root). It includes the security fix for `notify` and `brrr` ([#399](https://github.com/diegopetrucci/pi-extensions/pull/399)), so publish it soon. The Pi baseline stays at 1.12.0 and no fleet certification is claimed. Six regressions from [#370](https://github.com/diegopetrucci/pi-extensions/pull/370) were found and fixed during prep.

Public title: **Security fix: repositories can no longer run commands through notify**.

## Target package versions

- [ ] `@diegopetrucci/pi-agent-workflow-audit@0.1.23`
- [ ] `@diegopetrucci/pi-annotate-git-diff@0.1.21`
- [ ] `@diegopetrucci/pi-annotate-last-message@0.1.19`
- [ ] `@diegopetrucci/pi-brrr@0.1.20`
- [ ] `@diegopetrucci/pi-claude-fast@0.1.19`
- [ ] `@diegopetrucci/pi-code-reviewer@0.1.29`
- [ ] `@diegopetrucci/pi-confirm-destructive@0.1.19`
- [ ] `@diegopetrucci/pi-context-cap@0.1.20`
- [ ] `@diegopetrucci/pi-context-inspector@0.1.24`
- [ ] `@diegopetrucci/pi-contrarian@0.1.31`
- [ ] `@diegopetrucci/pi-developer@0.1.5`
- [ ] `@diegopetrucci/pi-diff-summarizer@0.1.6`
- [ ] `@diegopetrucci/pi-dirty-repo-guard@0.1.18`
- [ ] `@diegopetrucci/pi-fast@0.1.19`
- [ ] `@diegopetrucci/pi-git-footer@0.1.18`
- [ ] `@diegopetrucci/pi-gnosis@0.1.17`
- [ ] `@diegopetrucci/pi-inline-bash@0.1.20`
- [ ] `@diegopetrucci/pi-librarian@0.1.28`
- [ ] `@diegopetrucci/pi-minimal-footer@0.1.31`
- [ ] `@diegopetrucci/pi-notify@0.1.25`
- [ ] `@diegopetrucci/pi-openai-fast@0.1.21`
- [ ] `@diegopetrucci/pi-oracle@0.1.47`
- [ ] `@diegopetrucci/pi-permission-gate@0.1.25`
- [ ] `@diegopetrucci/pi-project-mcp-json@0.1.10`
- [ ] `@diegopetrucci/pi-quiet-tools@0.1.21`
- [ ] `@diegopetrucci/pi-repo-scout@0.1.6`
- [ ] `@diegopetrucci/pi-review@0.1.22`
- [ ] `@diegopetrucci/pi-test-runner@0.1.5`
- [ ] `@diegopetrucci/pi-todo@0.1.17`
- [ ] `@diegopetrucci/pi-token-report@0.1.4`
- [ ] `@diegopetrucci/pi-triage-comments@0.1.25`
- [ ] `@diegopetrucci/pi-web-scout@0.1.5`
- [ ] `pi-dynamic-context-pruning@0.1.21`
- [ ] `@diegopetrucci/pi-extensions@0.1.97`

## Validation evidence

- [x] Changelog placeholders replaced in the root `CHANGELOG.md` and the v0.1.97 package entries, all dated 2026-12-31.
- [x] Six regressions from [#370](https://github.com/diegopetrucci/pi-extensions/pull/370) found and fixed during prep.
- [x] No staged files (`git diff --cached` is empty).
- [x] `prepare-release` dry run for the 34 packages: changelog action `keep` for 32, `skip` for the 2 without a changelog, and 4 documents preserved.
- [x] `npm run format:check` passed.
- [x] `npm run test:affected` passed on macOS, Node 26.15.1, after the fast-forward to `0f306ac` (it ran full validation on the uncommitted tree): the tarball smoke test and 2,719 other tests passed, 0 failed, 2 skipped.
- [x] `npm run ci` passed on macOS, Node 26.15.1, on the uncommitted tree at base `0f306ac`: 2,719 tests passed, 0 failed, 2 skipped, plus the tarball smoke test.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` lists all 34 target versions.
- [ ] GitHub CI passes on the release PR.
- [x] Contributor audit of `v0.1.96..HEAD`: no external contributors; the script exits 1 because `gordicorp@gmail.com` maps to no GitHub login, and the maintainer confirmed on 2026-12-27 that it is his.

Observed 2026-12-31.

## Release-day notes

- Merge nothing into `main` between tagging and the end of publishing, including [#297](https://github.com/diegopetrucci/pi-extensions/pull/297).

## Agent-safe follow-up actions

- [x] run `npm run release:contributors -- --from v0.1.96 --to HEAD "docs/github-release-v0.1.97.md"` and fix any missing credits before committing and tagging
- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] after tagging, re-run `npm run release:contributors -- --from v0.1.96 --to v0.1.97 "docs/github-release-v0.1.97.md"` as final verification before dispatching publish.yml
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.97 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] before dispatch, confirm on npmjs.com that each selected package's `publish.yml` / `npm-release` trusted publisher shows Active (see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268)). If this check is skipped, record the maintainer's explicit waiver for this release.
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.23"],["@diegopetrucci/pi-annotate-git-diff","0.1.21"],["@diegopetrucci/pi-annotate-last-message","0.1.19"],["@diegopetrucci/pi-brrr","0.1.20"],["@diegopetrucci/pi-claude-fast","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.29"],["@diegopetrucci/pi-confirm-destructive","0.1.19"],["@diegopetrucci/pi-context-cap","0.1.20"],["@diegopetrucci/pi-context-inspector","0.1.24"],["@diegopetrucci/pi-contrarian","0.1.31"],["@diegopetrucci/pi-developer","0.1.5"],["@diegopetrucci/pi-diff-summarizer","0.1.6"],["@diegopetrucci/pi-dirty-repo-guard","0.1.18"],["@diegopetrucci/pi-fast","0.1.19"],["@diegopetrucci/pi-git-footer","0.1.18"],["@diegopetrucci/pi-gnosis","0.1.17"],["@diegopetrucci/pi-inline-bash","0.1.20"],["@diegopetrucci/pi-librarian","0.1.28"],["@diegopetrucci/pi-minimal-footer","0.1.31"],["@diegopetrucci/pi-notify","0.1.25"],["@diegopetrucci/pi-openai-fast","0.1.21"],["@diegopetrucci/pi-oracle","0.1.47"],["@diegopetrucci/pi-permission-gate","0.1.25"],["@diegopetrucci/pi-project-mcp-json","0.1.10"],["@diegopetrucci/pi-quiet-tools","0.1.21"],["@diegopetrucci/pi-repo-scout","0.1.6"],["@diegopetrucci/pi-review","0.1.22"],["@diegopetrucci/pi-test-runner","0.1.5"],["@diegopetrucci/pi-todo","0.1.17"],["@diegopetrucci/pi-token-report","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.25"],["@diegopetrucci/pi-web-scout","0.1.5"],["pi-dynamic-context-pruning","0.1.21"],["@diegopetrucci/pi-extensions","0.1.97"]] -->
