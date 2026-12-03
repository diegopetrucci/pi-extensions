This release adds the `/tokens` token-spend report as a new `token-report` extension and makes `/agent-workflow-audit` record its token spend in the parent session.

## Highlights

- **New `token-report` extension (`/tokens`):** generates a private local HTML token-spend report for the current session branch, covering per-model and per-tool spend, usage entries by kind and note, tool-result usage, cache-miss accounting, and latency. It is ported from The Last Harness `/tokens` with its accounting gaps fixed ([the-last-harness#965](https://github.com/diegopetrucci/the-last-harness/issues/965)): it counts every session usage entry kind and Pi tool-result usage on the active branch, and renders only structural fields (no transcript text, tool arguments, or tool-result payloads). It opens in the TUI, otherwise it reports the file path. It is also bundled in the umbrella package ([#255](https://github.com/diegopetrucci/pi-extensions/pull/255)).
- **`agent-workflow-audit` spend tracking:** `/agent-workflow-audit` now records its audit child session's token spend in the parent session with Pi 1.8.0's `pi.appendUsage` (kind `subagent`, note `agent-workflow-audit`), one entry per provider/model, so it shows in the footer cost and `/session` totals. It is recorded exactly once whether the audit succeeds, fails, times out, or is aborted; older Pi hosts without `appendUsage` skip it. The child session warms prompt caches only while running ([#254](https://github.com/diegopetrucci/pi-extensions/pull/254)).

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.18`
- `@diegopetrucci/pi-token-report@0.1.0`
- `@diegopetrucci/pi-extensions@0.1.91`

## Install

```bash
pi install npm:@diegopetrucci/pi-extensions
```

Install only the new helper:

```bash
pi install npm:@diegopetrucci/pi-token-report@0.1.0
```

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.18"],["@diegopetrucci/pi-token-report","0.1.0"],["@diegopetrucci/pi-extensions","0.1.91"]] -->
