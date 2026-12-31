# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.22] - 2026-12-31

- The fix loop now stops with a warning when a review or fix reply ends on a tool call or is still `pending` or `deferred`, instead of treating it as complete.

## [0.1.21] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- A pull request URL from another repository is refused. Before, `/review` could check out a pull request with the same number from the current one.
- The fix loop reads verdicts written as headings or in bold, ignores fenced examples, and stops when a review reply is empty, leaving the review open for `/end-review`.
- Folder reviews may report existing problems. Windows paths in quotes and `{placeholders}` in target names are kept.
- Output limits are reported apart from timeouts, and cancelling is reported once.

## [0.1.20] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.19] - 2026-11-22

- Reports git timeouts and failures instead of hiding them: the preset selector warns and defaults to uncommitted review when `git status` times out or fails, and the branch and commit pickers show an error when `git branch` or `git log` times out or fails.

## [0.1.18] - 2026-11-17

- git and gh commands now time out instead of hanging (30s for reads, 120s for `gh pr checkout`).
- A failed or timed-out `git status` now stops before `gh pr checkout`, and timed-out `git rev-parse`, `gh pr view` and `gh pr checkout` now say they timed out.
- Loop fixing no longer stops after the first fix pass with "Wait for the current response to finish" on Pi 1.5.x; the loop now waits for the real fix turn before starting the next review pass.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
