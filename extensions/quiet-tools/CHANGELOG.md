# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.21] - 2026-12-31

- Collapsed tool rows also show the path for calls that name it `filePath`. When a call has both `path` and `file_path`, `path` is shown.
- Collapsed `read` rows no longer show a line range when `offset` or `limit` isn't a positive whole number.

## [0.1.20] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- Paths are shortened with `~` only inside your home folder, not in folders whose name starts the same.
- Labels of terminal links are kept.

## [0.1.19] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.18] - 2026-11-22

- Compatible with Pi 1.6.0, whose renderers return read-only line arrays.

## [0.1.17] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
