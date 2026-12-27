# Publish checklist — v0.1.96

## Status and scope

Prepared on `release/v0.1.96-prep` from `origin/main` at `506c48d`. All 35 packages are selected (34 extensions and the umbrella root), because each one's `engines.node` changed. It includes the security fix for the read-only bash guards (#326), so publish it soon. No fleet markers change and no fleet certification is claimed.

Public title: **Security fix for read-only subagents, and Node 24.24 or later**.

## Target package versions

- [ ] `@diegopetrucci/pi-agent-workflow-audit@0.1.22`
- [ ] `@diegopetrucci/pi-annotate-git-diff@0.1.20`
- [ ] `@diegopetrucci/pi-annotate-last-message@0.1.18`
- [ ] `@diegopetrucci/pi-brrr@0.1.19`
- [ ] `@diegopetrucci/pi-claude-fast@0.1.18`
- [ ] `@diegopetrucci/pi-code-reviewer@0.1.28`
- [ ] `@diegopetrucci/pi-confirm-destructive@0.1.18`
- [ ] `@diegopetrucci/pi-context-cap@0.1.19`
- [ ] `@diegopetrucci/pi-context-inspector@0.1.23`
- [ ] `@diegopetrucci/pi-contrarian@0.1.30`
- [ ] `@diegopetrucci/pi-developer@0.1.4`
- [ ] `@diegopetrucci/pi-diff-summarizer@0.1.5`
- [ ] `@diegopetrucci/pi-dirty-repo-guard@0.1.17`
- [ ] `@diegopetrucci/pi-fast@0.1.18`
- [ ] `@diegopetrucci/pi-git-footer@0.1.17`
- [ ] `@diegopetrucci/pi-gnosis@0.1.16`
- [ ] `@diegopetrucci/pi-illustrations-to-explain-things@0.1.13`
- [ ] `@diegopetrucci/pi-inline-bash@0.1.19`
- [ ] `@diegopetrucci/pi-librarian@0.1.27`
- [ ] `@diegopetrucci/pi-minimal-footer@0.1.30`
- [ ] `@diegopetrucci/pi-notify@0.1.24`
- [ ] `@diegopetrucci/pi-openai-fast@0.1.20`
- [ ] `@diegopetrucci/pi-oracle@0.1.46`
- [ ] `@diegopetrucci/pi-permission-gate@0.1.24`
- [ ] `@diegopetrucci/pi-project-mcp-json@0.1.9`
- [ ] `@diegopetrucci/pi-quiet-tools@0.1.20`
- [ ] `@diegopetrucci/pi-repo-scout@0.1.5`
- [ ] `@diegopetrucci/pi-review@0.1.21`
- [ ] `@diegopetrucci/pi-test-runner@0.1.4`
- [ ] `@diegopetrucci/pi-todo@0.1.16`
- [ ] `@diegopetrucci/pi-token-report@0.1.3`
- [ ] `@diegopetrucci/pi-triage-comments@0.1.24`
- [ ] `@diegopetrucci/pi-web-scout@0.1.4`
- [ ] `pi-dynamic-context-pruning@0.1.20`
- [ ] `@diegopetrucci/pi-extensions@0.1.96`

## Validation evidence

- [x] `prepare-release --write` selected 35 packages; a dry-run after it reports changelog action `keep` for 32, `skip` for the 3 without a changelog, and 4 documents preserved.
- [x] Changelog placeholders replaced in all 32 CHANGELOG.md files, and each claim checked against the code by an independent review; its corrections are in.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` lists all 35 target versions.
- [x] `npm run ci` on macOS, Node 26.15.1: 2,480 tests, 2,477 passed, 2 skipped, 1 failed. The failure ("librarian retries transient cache release failures and reports persistent errors") also happens on `main` on this Mac, and not in GitHub CI.
- [x] GitHub CI passed on the release PR (Validate Node 24.24.0 and 26.15.1, CodeQL).
- [ ] Contributor audit of `v0.1.95..HEAD`: found no external contributor, but fails because GitHub links `gordicorp@gmail.com` to no account. The commits with it are by "Diego Petrucci". The maintainer must confirm the address, or add it to his GitHub account.

Observed 2026-12-27.

## Agent-safe follow-up actions

- [ ] run `npm run release:contributors -- --from v0.1.95 --to HEAD "docs/github-release-v0.1.96.md"` and fix any missing credits before committing and tagging
- [ ] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [ ] tag the release outside this tool
- [ ] push the branch and tag outside this tool
- [ ] after tagging, re-run `npm run release:contributors -- --from v0.1.95 --to v0.1.96 "docs/github-release-v0.1.96.md"` as final verification before dispatching publish.yml
- [ ] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [ ] with an explicit user release request, run `scripts/publish-release.mjs v0.1.96 --dry-run` and review the exact tag, body, package, and tarball evidence
- [ ] before dispatch, confirm on npmjs.com that each selected package's `publish.yml` / `npm-release` trusted publisher shows Active. `npm trust list` cannot show expiry (see [#268](https://github.com/diegopetrucci/pi-extensions/issues/268)). If this check is skipped, record the maintainer's explicit waiver for this release.
- [ ] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [ ] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [ ] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist
- [ ] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection
- [ ] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [ ] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.22"],["@diegopetrucci/pi-annotate-git-diff","0.1.20"],["@diegopetrucci/pi-annotate-last-message","0.1.18"],["@diegopetrucci/pi-brrr","0.1.19"],["@diegopetrucci/pi-claude-fast","0.1.18"],["@diegopetrucci/pi-code-reviewer","0.1.28"],["@diegopetrucci/pi-confirm-destructive","0.1.18"],["@diegopetrucci/pi-context-cap","0.1.19"],["@diegopetrucci/pi-context-inspector","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.30"],["@diegopetrucci/pi-developer","0.1.4"],["@diegopetrucci/pi-diff-summarizer","0.1.5"],["@diegopetrucci/pi-dirty-repo-guard","0.1.17"],["@diegopetrucci/pi-fast","0.1.18"],["@diegopetrucci/pi-git-footer","0.1.17"],["@diegopetrucci/pi-gnosis","0.1.16"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.13"],["@diegopetrucci/pi-inline-bash","0.1.19"],["@diegopetrucci/pi-librarian","0.1.27"],["@diegopetrucci/pi-minimal-footer","0.1.30"],["@diegopetrucci/pi-notify","0.1.24"],["@diegopetrucci/pi-openai-fast","0.1.20"],["@diegopetrucci/pi-oracle","0.1.46"],["@diegopetrucci/pi-permission-gate","0.1.24"],["@diegopetrucci/pi-project-mcp-json","0.1.9"],["@diegopetrucci/pi-quiet-tools","0.1.20"],["@diegopetrucci/pi-repo-scout","0.1.5"],["@diegopetrucci/pi-review","0.1.21"],["@diegopetrucci/pi-test-runner","0.1.4"],["@diegopetrucci/pi-todo","0.1.16"],["@diegopetrucci/pi-token-report","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.24"],["@diegopetrucci/pi-web-scout","0.1.4"],["pi-dynamic-context-pruning","0.1.20"],["@diegopetrucci/pi-extensions","0.1.96"]] -->
