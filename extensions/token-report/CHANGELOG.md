# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.1] - 2026-12-18

- Opening the `/tokens` report on Windows no longer goes through a shell: it uses the absolute System32 `rundll32.exe` instead of `cmd /c start`.

## [0.1.0] - 2026-12-03

- Initial release: `/tokens` generates a private local HTML token-spend report for the current session branch, with per-model, per-tool, usage-entry (by kind and note), tool-result usage, cache-miss, and latency accounting. It renders only structural fields (no transcript text, tool arguments, or tool-result payloads) and opens in the TUI, otherwise reports the file path.
- Counts every session `usage` entry (not only `cache_warm`) and Pi-standard tool-result `usage`, so totals follow Pi's accounting on the active branch (Pi's `/session` totals also include sibling branches).
