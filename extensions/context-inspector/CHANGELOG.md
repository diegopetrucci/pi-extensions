# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.24] - 2026-12-31

- Tool calls that name their file `file_path` are now attributed to that file in the report.

## [0.1.23] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- The current estimate is kept apart from the full branch history, and category numbers add up to the reported total.
- Drilldown buttons filter exactly the chosen field, and the legend follows every category control.
- Provider tokens that can't be attributed are shown without a dead filter, and details of nested calls and hidden images are kept.

## [0.1.22] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.21] - 2026-12-18

- Opening the report on Windows no longer goes through a shell: it uses the absolute System32 `rundll32.exe` instead of `cmd /c start`.

## [0.1.20] - 2026-11-27

- Bash truncation note matches Pi 1.7.0: it names the saved output path, the save error, or plain `Output truncated`.
- Bash tool results show why full output could not be saved (`fullOutputError`).

## [0.1.19] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
