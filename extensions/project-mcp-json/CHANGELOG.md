# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.6] - 2026-12-18

- `.mcp.json` entries may now set Pi 1.8.0's per-server MCP `protocol` field (`auto` or `2026-07-28`) on stdio and http servers, and it is passed through to Pi. Previously any entry carrying the field was skipped. Other values skip only that entry, with a warning that does not echo the value.

## [0.1.5] - 2026-11-17

- Servers with an invalid timeout or description are now skipped, with a warning in interactive sessions.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
