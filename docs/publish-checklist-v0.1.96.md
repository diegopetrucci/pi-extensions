# Publish checklist — v0.1.96

## Status and scope

**Published on 2026-12-27 and 2026-12-28** through the trusted `publish.yml` OIDC workflow (two runs). All 35 packages are on npm; see "Publication record" below. Prepared on `release/v0.1.96-prep` from `origin/main` at `506c48d`. All 35 packages are selected (34 extensions and the umbrella root), because each one's `engines.node` changed. It includes the security fix for the read-only bash guards (#326). No fleet markers change and no fleet certification is claimed.

Public title: **Security fix for read-only subagents, and Node 24.24 or later**.

## Target package versions

- [x] `@diegopetrucci/pi-agent-workflow-audit@0.1.22`
- [x] `@diegopetrucci/pi-annotate-git-diff@0.1.20`
- [x] `@diegopetrucci/pi-annotate-last-message@0.1.18`
- [x] `@diegopetrucci/pi-brrr@0.1.19`
- [x] `@diegopetrucci/pi-claude-fast@0.1.18`
- [x] `@diegopetrucci/pi-code-reviewer@0.1.28`
- [x] `@diegopetrucci/pi-confirm-destructive@0.1.18`
- [x] `@diegopetrucci/pi-context-cap@0.1.19`
- [x] `@diegopetrucci/pi-context-inspector@0.1.23`
- [x] `@diegopetrucci/pi-contrarian@0.1.30`
- [x] `@diegopetrucci/pi-developer@0.1.4`
- [x] `@diegopetrucci/pi-diff-summarizer@0.1.5`
- [x] `@diegopetrucci/pi-dirty-repo-guard@0.1.17`
- [x] `@diegopetrucci/pi-fast@0.1.18`
- [x] `@diegopetrucci/pi-git-footer@0.1.17`
- [x] `@diegopetrucci/pi-gnosis@0.1.16`
- [x] `@diegopetrucci/pi-illustrations-to-explain-things@0.1.13`
- [x] `@diegopetrucci/pi-inline-bash@0.1.19`
- [x] `@diegopetrucci/pi-librarian@0.1.27`
- [x] `@diegopetrucci/pi-minimal-footer@0.1.30`
- [x] `@diegopetrucci/pi-notify@0.1.24`
- [x] `@diegopetrucci/pi-openai-fast@0.1.20`
- [x] `@diegopetrucci/pi-oracle@0.1.46`
- [x] `@diegopetrucci/pi-permission-gate@0.1.24`
- [x] `@diegopetrucci/pi-project-mcp-json@0.1.9`
- [x] `@diegopetrucci/pi-quiet-tools@0.1.20`
- [x] `@diegopetrucci/pi-repo-scout@0.1.5`
- [x] `@diegopetrucci/pi-review@0.1.21`
- [x] `@diegopetrucci/pi-test-runner@0.1.4`
- [x] `@diegopetrucci/pi-todo@0.1.16`
- [x] `@diegopetrucci/pi-token-report@0.1.3`
- [x] `@diegopetrucci/pi-triage-comments@0.1.24`
- [x] `@diegopetrucci/pi-web-scout@0.1.4`
- [x] `pi-dynamic-context-pruning@0.1.20`
- [x] `@diegopetrucci/pi-extensions@0.1.96`

## Validation evidence

- [x] `prepare-release --write` selected 35 packages; a dry-run after it reports changelog action `keep` for 32, `skip` for the 3 without a changelog, and 4 documents preserved.
- [x] Changelog placeholders replaced in all 32 CHANGELOG.md files, and each claim checked against the code by an independent review; its corrections are in.
- [x] `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` lists all 35 target versions.
- [x] `npm run ci` on macOS, Node 26.15.1: 2,480 tests, 2,477 passed, 2 skipped, 1 failed. The failure ("librarian retries transient cache release failures and reports persistent errors") also happens on `main` on this Mac, and not in GitHub CI.
- [x] GitHub CI passed on the release PR (Validate Node 24.24.0 and 26.15.1, CodeQL).
- [x] Contributor audit of `v0.1.95..v0.1.96`: no external contributors to credit. The script still reports `gordicorp@gmail.com`, because GitHub links it to no account; the maintainer confirmed on 2026-12-27 that the address is his.

Observed 2026-12-27.

## Agent-safe follow-up actions

- [x] run `npm run release:contributors -- --from v0.1.95 --to HEAD "docs/github-release-v0.1.96.md"` and fix any missing credits before committing and tagging
- [x] obtain explicit user approval before any commit-creating command, then commit release prep changes outside this tool
- [x] tag the release outside this tool
- [x] push the branch and tag outside this tool
- [x] after tagging, re-run `npm run release:contributors -- --from v0.1.95 --to v0.1.96 "docs/github-release-v0.1.96.md"` as final verification before dispatching publish.yml
- [x] create the GitHub release outside this tool

## Authorized trusted OIDC release actions

- [x] with an explicit user release request, run `scripts/publish-release.mjs v0.1.96 --dry-run` and review the exact tag, body, package, and tarball evidence
- [x] dispatch the trusted `publish.yml` workflow only when the authenticated GitHub identity is permitted, from verified `main`, with the exact release tag in both `release_tag` and `confirmation` fields
- [x] inspect the verified package plan and confirm the audited contributor evidence and exact public-body/package evidence before approval
- [x] approve the protected `npm-release` environment deployment only with an eligible authenticated GitHub identity; required reviewers and the `main` deployment-branch restriction remain enforced and must never be bypassed or disabled; because the repository has a single maintainer, `npm-release` has `prevent_self_review` off, so record which identity dispatched and which approved, and note any self-approval explicitly in the release checklist. `diegopetrucci` dispatched and approved both runs
- [x] if GitHub rejects the identity's dispatch or approval, escalate to an eligible human; never bypass or disable protection (not needed)
- [x] let the workflow publish through npm OIDC only; never run local `npm publish` or use legacy npm token/OTP credentials
- [x] after verified workflow publication success, wait five minutes before post-publish registry/package-page or npm-install verification

## Publication record

- **Preparation and tag:** prep PR [#358](https://github.com/diegopetrucci/pi-extensions/pull/358) merged as `9cceeab`, with a tree identical to the PR head. CI passed on the merge commit. Annotated tag `v0.1.96` points to it.
- **GitHub release:** [v0.1.96](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.96), published 2026-12-27T21:18:48Z from `docs/github-release-v0.1.96.md`.
- **Dry run:** passed locally at the tag commit, with 35 `publish` and the umbrella last.
- **Run [52173225135](https://github.com/diegopetrucci/pi-extensions/actions/runs/52173225135)** (from `9cceeab`): published 30 packages, then failed on `pi-token-report@0.1.3` with `ENEEDAUTH` at 22:23 UTC on 2026-12-27. The maintainer had chosen to start without checking the trusted publishers.
- **Between the runs:**
  - The maintainer set up the trusted publisher of `pi-token-report` again.
  - #361 had been merged at 21:32 UTC, during the first run. The workflow refuses to publish while `main` differs from the tag, so [#363](https://github.com/diegopetrucci/pi-extensions/pull/363) reverted it for the time being. [#366](https://github.com/diegopetrucci/pi-extensions/pull/366) brings it back.
- **Run [52253498520](https://github.com/diegopetrucci/pi-extensions/actions/runs/52253498520)** (from `186c5e1`, tree identical to the tag): skipped the 30 and published the other 5, with the umbrella last. Finished at 08:24 UTC on 2026-12-28.
- **Verification** (2026-12-28, after five minutes): `latest` is the target version and provenance is present for 35 of 35, and a new dry run reports 35 `skip`. A clean `npm install --ignore-scripts` of `pi-extensions@0.1.96`, `pi-triage-comments@0.1.24` and `pi-token-report@0.1.3` works.
- **Lessons:**
  - npm gives a new trusted publisher about two days to be used once ("Pending validation"), and then it expires. This probably explains the earlier failures in [#268](https://github.com/diegopetrucci/pi-extensions/issues/268). Set one up right before the release that uses it.
  - Merge nothing into `main` between tagging and the end of publishing.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.22"],["@diegopetrucci/pi-annotate-git-diff","0.1.20"],["@diegopetrucci/pi-annotate-last-message","0.1.18"],["@diegopetrucci/pi-brrr","0.1.19"],["@diegopetrucci/pi-claude-fast","0.1.18"],["@diegopetrucci/pi-code-reviewer","0.1.28"],["@diegopetrucci/pi-confirm-destructive","0.1.18"],["@diegopetrucci/pi-context-cap","0.1.19"],["@diegopetrucci/pi-context-inspector","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.30"],["@diegopetrucci/pi-developer","0.1.4"],["@diegopetrucci/pi-diff-summarizer","0.1.5"],["@diegopetrucci/pi-dirty-repo-guard","0.1.17"],["@diegopetrucci/pi-fast","0.1.18"],["@diegopetrucci/pi-git-footer","0.1.17"],["@diegopetrucci/pi-gnosis","0.1.16"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.13"],["@diegopetrucci/pi-inline-bash","0.1.19"],["@diegopetrucci/pi-librarian","0.1.27"],["@diegopetrucci/pi-minimal-footer","0.1.30"],["@diegopetrucci/pi-notify","0.1.24"],["@diegopetrucci/pi-openai-fast","0.1.20"],["@diegopetrucci/pi-oracle","0.1.46"],["@diegopetrucci/pi-permission-gate","0.1.24"],["@diegopetrucci/pi-project-mcp-json","0.1.9"],["@diegopetrucci/pi-quiet-tools","0.1.20"],["@diegopetrucci/pi-repo-scout","0.1.5"],["@diegopetrucci/pi-review","0.1.21"],["@diegopetrucci/pi-test-runner","0.1.4"],["@diegopetrucci/pi-todo","0.1.16"],["@diegopetrucci/pi-token-report","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.24"],["@diegopetrucci/pi-web-scout","0.1.4"],["pi-dynamic-context-pruning","0.1.20"],["@diegopetrucci/pi-extensions","0.1.96"]] -->
