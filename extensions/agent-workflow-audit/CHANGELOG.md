# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.21] - 2026-12-22

- Read-only path guards now handle Pi 1.11's path reading: Pi 1.11 reads paths as written, without stripping a leading `@` or mapping Unicode spaces, and also tries spelling variants. The guards check both the Pi 1.11 and older Pi interpretations and block the read if either leaves the checkout. Symlinks are resolved the way the filesystem follows them.
- Fixed reads being blocked in checkouts whose path contains an apostrophe. Tests now cover checkouts named `Bob's repo`, `café` and `x AM.y`.

## [0.1.20] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.19] - 2026-12-18

- Pressing Esc twice within one second now cancels a running `/agent-workflow-audit` in the TUI. Previously a running audit could not be cancelled and ran to its 12-minute timeout. The first Esc passes through so overlays and autocomplete keep working, Esc is ignored while the parent session is streaming, and RPC mode does not advertise Esc cancellation.
- Cancellation takes precedence over a final answer, and the audit's spend is still recorded exactly once.

## [0.1.18] - 2026-12-03

- `/agent-workflow-audit` now records its audit child session's token spend in the parent session with Pi 1.8.0's `pi.appendUsage` (kind `subagent`, note `agent-workflow-audit`), one entry per provider/model, so the spend shows in the footer cost and `/session` totals.
- The spend is recorded exactly once whether the audit succeeds, fails, times out, or is aborted. Older Pi hosts without `appendUsage` skip recording.

## [0.1.17] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
