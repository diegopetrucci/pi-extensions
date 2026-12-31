# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.10] - 2026-12-31

- No user-facing changes; the rest is internal.

## [0.1.9] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- A command or URL that is empty after variables are filled in is skipped with a warning.
- A server whose OAuth callback port isn't a whole number from 1 to 65535 is skipped with a warning.
- A server with an environment variable or header named `__proto__` is skipped with a warning, because Pi can silently drop it.

## [0.1.8] - 2026-12-23

- Loads `pi-mcp-adapter` servers from `.mcp.json`. `disabled: true` servers are not registered; `auth: "oauth"` and `auth: false` are accepted (other `auth` values are still skipped with a warning); `lifecycle`, `idleTimeout`, `searchKeywords`, `debug`, `trace` and `directTools` are dropped with one warning per server; `requestTimeoutMs` maps to `timeout` in seconds.
- Servers with `includeTools`, `excludeTools` or `approveTools` are still skipped with a warning, because these restrict tool access and cannot be applied.
- **Behavior change:** a top-level `settings.approveTools` other than `false` or `[]` now skips every server in the file with a single warning, so servers in such files that loaded before no longer load.

## [0.1.7] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.6] - 2026-12-18

- `.mcp.json` entries may now set Pi 1.8.0's per-server MCP `protocol` field (`auto` or `2026-07-28`) on stdio and http servers, and it is passed through to Pi. Previously any entry carrying the field was skipped. Other values skip only that entry, with a warning that does not echo the value.

## [0.1.5] - 2026-11-17

- Servers with an invalid timeout or description are now skipped, with a warning in interactive sessions.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
