# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.0] - 2026-12-03

- Initial release: `/tokens` command and local HTML report with session token-spend analyzer with per-model, per-tool, subagent, and cache-miss accounting.
- Counts every session `usage` entry (not only `cache_warm`) and Pi-standard tool-result `usage`, so totals follow Pi's accounting on the active branch (Pi's `/session` totals also include sibling branches).
