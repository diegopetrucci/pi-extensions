# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.18] - 2026-12-03

- `/agent-workflow-audit` now records its audit child session's token spend in the parent session with Pi 1.8.0's `pi.appendUsage` (kind `subagent`, note `agent-workflow-audit`), one entry per provider/model, so the spend shows in the footer cost and `/session` totals.
- The spend is recorded exactly once whether the audit succeeds, fails, times out, or is aborted. Older Pi hosts without `appendUsage` skip recording.

## [0.1.17] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
