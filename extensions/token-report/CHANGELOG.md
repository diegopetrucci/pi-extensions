# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.4] - 2026-12-31

- Cache-miss idle time is measured between request start times, and shows `—` when it is unknown.
- A model switch in cache misses is detected from the model that served the reply.
- Reused tool call IDs are paired one call at a time, and a result is counted in the turn that made the call. Overlapping calls with the same ID aren't paired.
- Images in tool results count towards estimated tool tokens.
- PowerShell is listed under built-in tools, and Pi's MCP resource tools and native MCP tools under direct MCP tools.

## [0.1.3] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- Tools that appear only as results are counted under Tool sources.
- Usage records with only cache or cost values are counted, including explicit zeroes.
- Coverage and the timeline follow the active branch, as the rest of the report does. Entries with the same label but another provider or model are kept apart.
- Native MCP tools are recognised without catalog metadata.
- Tool calls recorded under `toolName` are counted, also without a timestamp.

## [0.1.2] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.1] - 2026-12-18

- Opening the `/tokens` report on Windows no longer goes through a shell: it uses the absolute System32 `rundll32.exe` instead of `cmd /c start`.

## [0.1.0] - 2026-12-03

- Initial release: `/tokens` generates a private local HTML token-spend report for the current session branch, with per-model, per-tool, usage-entry (by kind and note), tool-result usage, cache-miss, and latency accounting. It renders only structural fields (no transcript text, tool arguments, or tool-result payloads) and opens in the TUI, otherwise reports the file path.
- Counts every session `usage` entry (not only `cache_warm`) and Pi-standard tool-result `usage`, so totals follow Pi's accounting on the active branch (Pi's `/session` totals also include sibling branches).
