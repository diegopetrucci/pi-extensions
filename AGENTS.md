# Repository Guidelines

## Completion Reminder

After completing work in this repository, trigger or walk through the release checklist and publishing flow only when the change adds a user-facing feature or tests, certifies, or bumps compatibility with a new Pi version, including `.pi-fleet-tested-version` changes. Do not trigger a release for other maintenance-only changes—such as hardening, tests unrelated to new Pi compatibility, documentation, packaging, or internal tooling—unless the user explicitly requests one.

## README Extension Ordering

Keep the list of extensions in `README.md` alphabetically ordered.

## Branch and Pull Request Workflow

* Do not commit directly to `main` in this repository, except under the docs-only exception below. For any other change, create or switch to a non-`main` branch before committing, push the branch, and open a pull request targeting `main`. If work starts while checked out on `main`, create the branch before staging or committing changes. Prefer git worktrees whenever possible.
* Before opening a pull request, run `git fetch origin` and check whether the branch is behind `origin/main`. If it is, rebase onto `origin/main` before pushing and opening the PR.
* Once a PR is pushed, if there are conflicts, immediately start investigating how to fix them. If there are no conflicts, check CI and PR comments after four minutes. Do not ask the human if you should check, do it automatically. If CI fails or there are comments, investigate, and ask the user what to do once done.
* Docs-only exception: a PR is the default, but the user may choose to commit directly to `main` for an eligible change.
  * Eligible: only `docs/**`, the root `README.md`, or `extensions/*/README.md`, optionally with `.gnosis/entries.jsonl` entries describing that same docs work.
  * Not eligible (always use a PR): code, tests, scripts, `package.json`, `package-lock.json`, `CHANGELOG.md` files, `AGENTS.md`, `.github/**`, `.pi-fleet-tested-version` markers, and any release-preparation change.
  * For an eligible change, ask the user each time whether to open a PR or commit directly to `main`; the default is a PR. Explicit commit approval is still required.
  * Direct-to-main procedure: base the commit on the latest `origin/main`; before pushing, run `npm run ci` and `git diff --check`; push fast-forward only with `git push origin HEAD:main`, never force-push; if the push is rejected because `main` moved, fetch, rebase, re-validate, and retry; check CI on the pushed commit after four minutes, as for PRs, and report any failure to the user.
  * Never push directly to `main` between creating a release tag and finishing its publication: publish verification runs against current `main` and refuses when a package's publishable content (including READMEs) no longer matches the tag, as in the v0.1.92 incident.
  * The GitHub "Main" ruleset lets repository admins bypass it and the bypass cannot be limited to paths, so this eligibility rule is enforced only by these instructions.

## Release Checklist Automation

When walking through a release checklist, the agent should run all agent-safe release steps in order: preflight checks, local smoke tests, package dry-runs, commits/tags, pushes, and GitHub release creation. Obtain explicit user approval before any commit-creating command, and keep the non-`main` branch and human-reviewed pull-request/merge safeguards. A docs-only post-publication record (such as `docs/publish-checklist-v<version>.md` updates) may use the direct-to-main exception when the user chooses it. Refresh dependencies with `npm ci` before local validation, then run `npm run preflight:install-state` to confirm installed packages match `package-lock.json` before smoke tests. For a future release request with explicit user release authorization, an agent may use the trusted `publish.yml` GitHub Actions workflow: dispatch it from verified `main` with the exact release tag in both confirmation fields, inspect the verified package plan, and approve the protected `npm-release` deployment only when the authenticated GitHub identity is an eligible reviewer. If GitHub rejects the identity's dispatch or approval, stop and escalate to an eligible human. The workflow's npm OIDC job is the only live publishing path: do not run local `npm publish` or use legacy npm token/OTP credentials. After verified workflow publication success, wait 5 minutes before checking npm registry/package pages or running npm-install validation, because npm propagation can lag. After the 5-minute wait, resume post-publish validation.

## GitHub Release Body Style

Keep `docs/github-release-*.md` as the exact public GitHub release body. Do not include internal document titles like `GitHub release body — ...` or redundant version headings; the release tag already supplies the version. Start with a short summary, then public sections such as `## Highlights`, `## Packages`, and `## Install`. Do not include an "Included docs" section in public release bodies. Use descriptive GitHub release titles instead of repeating the version.

## Release Contributor Credits

Future release authors must audit merged pull requests and commit/coauthor metadata in the tag range from the previous release to the target release. Credit external human contributors with linked GitHub handles, short contribution descriptions, and links to the relevant pull request or commit. Exclude bots and the repository owner, and omit the `## Contributors` section when it would be empty. Generated release-document scaffolds require this manual audit. Before publication, verify the checked-in credits; after publication, verify the published credits and exact body parity with `docs/github-release-<tag>.md`.

## Memory

At the start of any task, run `gn help plan` and follow its instructions.
After finishing a task, run `gn help review`.
Always commit gnosis changes (`.gnosis/entries.jsonl`) in the same branch and pull request (or the same direct commit to `main`) as the work they describe; never leave them uncommitted.
