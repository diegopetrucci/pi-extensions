# Release notes — v0.1.91

## Public title

**`/tokens` token-spend reports and audit spend tracking**

## Highlights

- **New `token-report` extension (`/tokens`):** generates a private local HTML token-spend report for the current session branch, covering per-model and per-tool spend, usage entries by kind and note, tool-result usage, cache-miss accounting, and latency. It is ported from The Last Harness `/tokens` with its accounting gaps fixed ([the-last-harness#965](https://github.com/diegopetrucci/the-last-harness/issues/965)): it counts every session usage entry kind and Pi tool-result usage on the active branch, and renders only structural fields (no transcript text, tool arguments, or tool-result payloads). It opens in the TUI, otherwise it reports the file path. It is also bundled in the umbrella package ([#255](https://github.com/diegopetrucci/pi-extensions/pull/255)).
- **`agent-workflow-audit` spend tracking:** `/agent-workflow-audit` now records its audit child session's token spend in the parent session with Pi 1.8.0's `pi.appendUsage` (kind `subagent`, note `agent-workflow-audit`), one entry per provider/model, so it shows in the footer cost and `/session` totals. It is recorded exactly once whether the audit succeeds, fails, times out, or is aborted; older Pi hosts without `appendUsage` skip it. The child session warms prompt caches only while running ([#254](https://github.com/diegopetrucci/pi-extensions/pull/254)).
- **Documentation:** docs-only changes ([#253](https://github.com/diegopetrucci/pi-extensions/pull/253)); there is no package change.

## Scope

Prepared 2026-12-03 on `release/v0.1.91-prep` from `origin/main` at `0400700`, from the changes since `v0.1.90`. Three packages are selected below: `agent-workflow-audit`, the new `token-report`, and the umbrella `@diegopetrucci/pi-extensions`. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording. No fleet markers change.

## Packaging

- `@diegopetrucci/pi-agent-workflow-audit@0.1.18`
- `@diegopetrucci/pi-token-report@0.1.0`
- `@diegopetrucci/pi-extensions@0.1.91`

## First publication of pi-token-report

`@diegopetrucci/pi-token-report` does not exist on npm yet. Per `docs/publish-release-helper.md`, a new package must be bootstrapped interactively by the human owner before trusted publishing can be configured, then the trusted publisher is added and verified:

```bash
npm trust github @diegopetrucci/pi-token-report --file publish.yml --repository diegopetrucci/pi-extensions --environment npm-release --allow-publish --yes
npm trust list @diegopetrucci/pi-token-report
```

If the exact `0.1.0` artifact is bootstrapped this way, the workflow skips it (verification-only), so `0.1.0` will not have OIDC provenance. The v0.1.87 precedent (`docs/publish-checklist-v0.1.87.md`) hit `ENEEDAUTH` for packages bootstrapped without a trusted publisher. Agents must not run local `npm publish`, use tokens, placeholder versions, or bypasses.

## Validation

The `prepare-release --write` run selected 3 packages. `npm ci` and `npm run preflight:install-state` passed, `npm run ci` passed with 1,596 tests (0 failed, 2 skipped), and the `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` check passed.

## Contributor audit

The range `v0.1.90..0400700` contains only repository-owner commits plus The Last Harness co-author trailer. No external human contributors or bots are credited, so the public body omits `## Contributors`. Reaudit through the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.18"],["@diegopetrucci/pi-token-report","0.1.0"],["@diegopetrucci/pi-extensions","0.1.91"]] -->
