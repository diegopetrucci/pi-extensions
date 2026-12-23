This release lets Pi load `pi-mcp-adapter` servers from `.mcp.json`, and moves the read-only bash guard of four subagents into one shared module (internal refactor).

## Highlights

- **`project-mcp-json` loads `pi-mcp-adapter` servers ([#283](https://github.com/diegopetrucci/pi-extensions/pull/283), closes [#282](https://github.com/diegopetrucci/pi-extensions/issues/282)):** `.mcp.json` entries written for `pi-mcp-adapter` now load instead of being rejected for unknown fields. `disabled: true` servers are not registered (`disabled: false` is ignored); `auth: "oauth"` and `auth: false` are accepted, and any other `auth` still skips the server with a warning. `lifecycle`, `idleTimeout`, `searchKeywords`, `debug`, `trace` and `directTools` are dropped, with one warning per loaded server that names the fields but never their values. `requestTimeoutMs` maps to `timeout` in seconds when it is a finite number above 0 and the entry has no `timeout`; otherwise it is dropped and named in the warning. Servers with `includeTools`, `excludeTools` or `approveTools` are still skipped with a warning, because these restrict tool access and cannot be applied (they are not translated, since dropping them would widen access).
- **Behavior change — servers that loaded before can stop loading:** a top-level `settings.approveTools` other than `false` or `[]` now skips **every** server in the `.mcp.json` file, with a single warning. Other top-level `settings` are ignored. If your `.mcp.json` sets `settings.approveTools` (for example for `pi-mcp-adapter`), its servers no longer load in Pi, because Pi cannot apply that approval and loading them would widen access. Removing the setting, or setting it to `false` or `[]`, lets them load again, but their tools then run without that approval.
- **Shared read-only bash guard ([#277](https://github.com/diegopetrucci/pi-extensions/pull/277)):** `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments` now take their read-only bash guard from one shared module instead of four copies. This is an internal refactor. Before releasing, the v0.1.94 guard and the current guard were run on the same 458 allowed and blocked `git`, `gh`, `pwd` and shell commands in each of the four packages, and the allow/block decision and the block message were identical in every case (0 differences). That shows no behavior change for those commands; it is not a proof for every possible command.
- **`oracle`:** README only. Removes a link to the provider matrix doc. No behavior change.
- **Umbrella:** `@diegopetrucci/pi-extensions@0.1.95` bundles the above. The development baseline stays Pi 1.11.0 (automated checks only; no fleet certification is claimed).

## Packages

- `@diegopetrucci/pi-code-reviewer@0.1.27`
- `@diegopetrucci/pi-diff-summarizer@0.1.4`
- `@diegopetrucci/pi-oracle@0.1.45`
- `@diegopetrucci/pi-project-mcp-json@0.1.8`
- `@diegopetrucci/pi-repo-scout@0.1.4`
- `@diegopetrucci/pi-triage-comments@0.1.23`
- `@diegopetrucci/pi-extensions@0.1.95`

## Install

```bash
pi install npm:@diegopetrucci/pi-extensions
```

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.27"],["@diegopetrucci/pi-diff-summarizer","0.1.4"],["@diegopetrucci/pi-oracle","0.1.45"],["@diegopetrucci/pi-project-mcp-json","0.1.8"],["@diegopetrucci/pi-repo-scout","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.23"],["@diegopetrucci/pi-extensions","0.1.95"]] -->
