# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.20] - 2026-12-31

- **Security:** A repository that Pi trusted without asking could redirect the webhook in its project `brrr.json`, and so receive the agent's answer.
- **Breaking:** Project `brrr.json` is no longer read. Move any settings you want to keep to the global file, `~/.pi/agent/extensions/brrr.json` by default.

## [0.1.19] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- Project names and paths that contain template text are shown as they are.
- Messages at the length limit are cut between whole characters, so emoji stay intact.

## [0.1.18] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.17] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
