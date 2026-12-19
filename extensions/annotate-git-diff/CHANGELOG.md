# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.19] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.18] - 2026-11-17

- git commands now time out after 30s and clipboard commands after 5s, instead of hanging Pi.
- A git timeout now fails the review with a timeout error instead of looking like an empty diff.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
