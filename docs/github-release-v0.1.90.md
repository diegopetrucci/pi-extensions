This release adds Pi 1.8.0 development compatibility and refreshes the `oracle`, `contrarian`, and `code-reviewer` model ladders, ranking GLM-5.4 above GLM-5.3 on more providers.

## Highlights

- **Pi 1.8.0 development compatibility:** the development baseline moves to Pi 1.8.0, with automated checks only (`docs/pi-1.8.0-validation.md`). This release makes no fleet certification claim, and the `.pi-fleet-tested-version` markers are unchanged ([#251](https://github.com/diegopetrucci/pi-extensions/pull/251)).
- **Refreshed model ladders (`oracle`, `contrarian`, `code-reviewer`):** stale ladder patterns that no longer match the catalog are removed; `glm-5.4` ranks directly above `glm-5.3` on `baseten` and `opencode-go` (all three) and on `radius`, `openrouter`, and `vercel-ai-gateway` (`oracle` and `contrarian`); and `mistral` uses `zai-glm-5-4` instead of `zai-glm-5-2` ([#251](https://github.com/diegopetrucci/pi-extensions/pull/251)).

## Packages

- `@diegopetrucci/pi-code-reviewer@0.1.23`
- `@diegopetrucci/pi-contrarian@0.1.26`
- `@diegopetrucci/pi-oracle@0.1.41`
- `@diegopetrucci/pi-extensions@0.1.90`

## Install

```bash
pi install npm:@diegopetrucci/pi-extensions
```

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.41"],["@diegopetrucci/pi-extensions","0.1.90"]] -->
