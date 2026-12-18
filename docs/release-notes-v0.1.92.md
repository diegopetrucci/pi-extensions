# Release notes — v0.1.92

## Public title

**GPT-6.3 Astra support and Pi 1.10.0 compatibility**

## Highlights

- **Pi 1.10.0 development compatibility:** the development baseline moves to Pi 1.10.0, with automated checks only (`docs/pi-1.10.0-validation.md`). This release makes no fleet certification claim, and the `.pi-fleet-tested-version` markers are unchanged ([#264](https://github.com/diegopetrucci/pi-extensions/pull/264)).
- **GPT-6.3 Astra in `fast`:** GPT-6.3 Astra is supported for Codex priority and direct OpenAI API Fast mode. It is not available for `/ultrafast`, because OpenAI does not support Ultrafast for it ([#264](https://github.com/diegopetrucci/pi-extensions/pull/264)).
- **Refreshed model ladders (`oracle`, `contrarian`, `code-reviewer`):** GPT-6.3 Astra ranks directly above GPT-6.2 Astra where the catalog has it, MiniMax M4, `glm-5.4`, `kimi-k3.1-pro`, and `gemini-4-carbon` are added in their provider ladders, and entries removed from the Pi 1.10.0 catalog are dropped. The new `google-ai-ultra` provider is intentionally left unranked ([#264](https://github.com/diegopetrucci/pi-extensions/pull/264)).
- **`agent-workflow-audit` double-Esc cancel:** pressing Esc twice within one second cancels a running `/agent-workflow-audit` in the TUI, instead of it running to its 12-minute timeout. Its token spend is still recorded exactly once ([#260](https://github.com/diegopetrucci/pi-extensions/pull/260)).
- **Shell-free Windows report opener (`context-inspector`, `token-report`):** reports open on Windows through the absolute System32 `rundll32.exe` instead of `cmd /c start` ([#261](https://github.com/diegopetrucci/pi-extensions/pull/261)).
- **`project-mcp-json` MCP `protocol` field:** `.mcp.json` entries may set Pi 1.8.0's per-server `protocol` (`auto` or `2026-07-28`), which is passed through to Pi instead of the entry being skipped ([#257](https://github.com/diegopetrucci/pi-extensions/pull/257)).
- **Bun git installs run `glimpseui`'s postinstall:** `glimpseui` is now in the root `trustedDependencies`, so `pi install git:github.com/diegopetrucci/pi-extensions` under Bun builds its native host like npm does, instead of printing "Blocked 1 postinstall" ([#263](https://github.com/diegopetrucci/pi-extensions/pull/263)).
- **Documentation and maintenance:** `AGENTS.md`, Pi 1.8.0 smoke docs, and the v0.1.91 publication record change docs only; there is no package change.

## Scope

Prepared 2026-12-18 on `release/v0.1.92-prep` from `origin/main` at `d3fd6a0`, from the changes since `v0.1.91`. Nine packages are selected below: `agent-workflow-audit`, `code-reviewer`, `context-inspector`, `contrarian`, `fast`, `oracle`, `project-mcp-json`, `token-report`, and the umbrella `@diegopetrucci/pi-extensions`. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording. No fleet markers change.

## Packaging

- `@diegopetrucci/pi-agent-workflow-audit@0.1.19`
- `@diegopetrucci/pi-code-reviewer@0.1.24`
- `@diegopetrucci/pi-context-inspector@0.1.21`
- `@diegopetrucci/pi-contrarian@0.1.27`
- `@diegopetrucci/pi-fast@0.1.15`
- `@diegopetrucci/pi-oracle@0.1.42`
- `@diegopetrucci/pi-project-mcp-json@0.1.6`
- `@diegopetrucci/pi-token-report@0.1.1`
- `@diegopetrucci/pi-extensions@0.1.92`

## Validation

Re-run on 2026-12-18 (~16:56Z) after rebasing onto `d3fd6a0`: `npm ci` and `npm run preflight:install-state` passed (129 installed packages and 35 local package entries matched). `npm run ci` passed with 1,633 tests (0 failed, 2 skipped; 1,632 before #263 added a test). The `prepare-release` dry-run re-run reported the same 9 packages with changelog action `keep` for all and 4 documents preserved. `npm pack --dry-run --workspaces --include-workspace-root --ignore-scripts` passed and lists all 9 target versions. Root `package.json` has `trustedDependencies: ["glimpseui"]`. `git diff --check` passed and no files are staged.

## Contributor audit

The range `v0.1.91..d3fd6a0` contains one external contributor, @bromoket ([#263](https://github.com/diegopetrucci/pi-extensions/pull/263), `d3fd6a0`, co-authored trailer), who is credited in the public body's `## Contributors` section. All other commits are repository-owner commits plus The Last Harness co-author trailer; no bots are credited. Reaudit through the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.24"],["@diegopetrucci/pi-context-inspector","0.1.21"],["@diegopetrucci/pi-contrarian","0.1.27"],["@diegopetrucci/pi-fast","0.1.15"],["@diegopetrucci/pi-oracle","0.1.42"],["@diegopetrucci/pi-project-mcp-json","0.1.6"],["@diegopetrucci/pi-token-report","0.1.1"],["@diegopetrucci/pi-extensions","0.1.92"]] -->
