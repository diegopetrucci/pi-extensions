# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.31] - 2026-12-31

- Switching branches no longer leaves the previous branch's Git status and pull request number on screen; they are refreshed at once.

## [0.1.30] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- Doesn't start Git or GitHub CLI processes when Pi has no display.
- Pending lookups are dropped when you withdraw trust from a project, and closed footers stop refreshing.
- A branch named `detached` gets its pull request, Codex account IDs outside ASCII are read correctly, and very long intervals no longer turn into constant refreshing.

## [0.1.29] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.28] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
