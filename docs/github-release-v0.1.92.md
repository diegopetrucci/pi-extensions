This release adds GPT-6.3 Astra support in `fast` and the `oracle`, `contrarian`, and `code-reviewer` model ladders with Pi 1.10.0 development compatibility, lets a double Esc cancel a running `/agent-workflow-audit`, opens `context-inspector` and `token-report` reports on Windows without a shell, lets `project-mcp-json` accept Pi 1.8.0's MCP `protocol` field, and fixes Bun git installs so `glimpseui`'s postinstall runs.

> **Note:** `@diegopetrucci/pi-extensions@0.1.92` was not published to npm and is superseded by `0.1.93` ([v0.1.93 release](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.93)). The other eight packages below were published.

## Highlights

- **Pi 1.10.0 development compatibility:** the development baseline moves to Pi 1.10.0, with automated checks only (`docs/pi-1.10.0-validation.md`). This release makes no fleet certification claim, and the `.pi-fleet-tested-version` markers are unchanged ([#264](https://github.com/diegopetrucci/pi-extensions/pull/264)).
- **GPT-6.3 Astra in `fast`:** GPT-6.3 Astra is supported for Codex priority and direct OpenAI API Fast mode. It is not available for `/ultrafast`, because OpenAI does not support Ultrafast for it ([#264](https://github.com/diegopetrucci/pi-extensions/pull/264)).
- **Refreshed model ladders (`oracle`, `contrarian`, `code-reviewer`):** GPT-6.3 Astra ranks directly above GPT-6.2 Astra where the catalog has it, MiniMax M4, `glm-5.4`, `kimi-k3.1-pro`, and `gemini-4-carbon` are added in their provider ladders, and entries removed from the Pi 1.10.0 catalog are dropped. The new `google-ai-ultra` provider is intentionally left unranked ([#264](https://github.com/diegopetrucci/pi-extensions/pull/264)).
- **`agent-workflow-audit` double-Esc cancel:** pressing Esc twice within one second cancels a running `/agent-workflow-audit` in the TUI, instead of it running to its 12-minute timeout. Its token spend is still recorded exactly once ([#260](https://github.com/diegopetrucci/pi-extensions/pull/260)).
- **Shell-free Windows report opener (`context-inspector`, `token-report`):** reports open on Windows through the absolute System32 `rundll32.exe` instead of `cmd /c start` ([#261](https://github.com/diegopetrucci/pi-extensions/pull/261)).
- **`project-mcp-json` MCP `protocol` field:** `.mcp.json` entries may set Pi 1.8.0's per-server `protocol` (`auto` or `2026-07-28`), which is passed through to Pi instead of the entry being skipped ([#257](https://github.com/diegopetrucci/pi-extensions/pull/257)).
- **Bun git installs run `glimpseui`'s postinstall:** `glimpseui` is now in the root `trustedDependencies`, so `pi install git:github.com/diegopetrucci/pi-extensions` under Bun builds its native host like npm does, instead of printing "Blocked 1 postinstall" ([#263](https://github.com/diegopetrucci/pi-extensions/pull/263)).

## Contributors

- [@bromoket](https://github.com/bromoket) fixed Bun git installs by trusting `glimpseui` so its postinstall runs ([#263](https://github.com/diegopetrucci/pi-extensions/pull/263)).

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.19`
- `@diegopetrucci/pi-code-reviewer@0.1.24`
- `@diegopetrucci/pi-context-inspector@0.1.21`
- `@diegopetrucci/pi-contrarian@0.1.27`
- `@diegopetrucci/pi-fast@0.1.15`
- `@diegopetrucci/pi-oracle@0.1.42`
- `@diegopetrucci/pi-project-mcp-json@0.1.6`
- `@diegopetrucci/pi-token-report@0.1.1`
- `@diegopetrucci/pi-extensions@0.1.92`

## Install

```bash
pi install npm:@diegopetrucci/pi-extensions
```

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.24"],["@diegopetrucci/pi-context-inspector","0.1.21"],["@diegopetrucci/pi-contrarian","0.1.27"],["@diegopetrucci/pi-fast","0.1.15"],["@diegopetrucci/pi-oracle","0.1.42"],["@diegopetrucci/pi-project-mcp-json","0.1.6"],["@diegopetrucci/pi-token-report","0.1.1"],["@diegopetrucci/pi-extensions","0.1.92"]] -->
