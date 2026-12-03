# Release notes — v0.1.90

## Public title

**Pi 1.8.0 compatibility and GLM-5.4 model ladders**

## Highlights

- **Pi 1.8.0 development compatibility:** the development baseline moves to Pi 1.8.0, with automated checks only (`docs/pi-1.8.0-validation.md`). This release makes no fleet certification claim, and the `.pi-fleet-tested-version` markers are unchanged ([#251](https://github.com/diegopetrucci/pi-extensions/pull/251)).
- **Refreshed model ladders (`oracle`, `contrarian`, `code-reviewer`):** stale ladder patterns that no longer match the catalog are removed; `glm-5.4` ranks directly above `glm-5.3` on `baseten` and `opencode-go` (all three) and on `radius`, `openrouter`, and `vercel-ai-gateway` (`oracle` and `contrarian`); and `mistral` uses `zai-glm-5-4` instead of `zai-glm-5-2` ([#251](https://github.com/diegopetrucci/pi-extensions/pull/251)).
- **`/review` navigation tests:** added test coverage only; there is no package behavior change.

## Scope

Prepared 2026-12-03 on `release/v0.1.90-prep` from `origin/main` at `d84e263`, from the changes since `v0.1.89`. Four packages are selected below: `code-reviewer`, `contrarian`, `oracle`, and the umbrella `@diegopetrucci/pi-extensions`. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording. No fleet markers change.

## Packaging

- `@diegopetrucci/pi-code-reviewer@0.1.23`
- `@diegopetrucci/pi-contrarian@0.1.26`
- `@diegopetrucci/pi-oracle@0.1.41`
- `@diegopetrucci/pi-extensions@0.1.90`

## Validation

No release validation has been recorded yet beyond preparation facts: the `prepare-release --write` run selected 4 packages. Record further evidence here only after commands have completed (final validation is tracked separately).

## Contributor audit

The range `v0.1.89..d84e263` contains only repository-owner commits plus The Last Harness co-author trailer. No external human contributors or bots are credited, so the public body omits `## Contributors`. Reaudit through the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.41"],["@diegopetrucci/pi-extensions","0.1.90"]] -->
