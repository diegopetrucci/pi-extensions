# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.22] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.21] - 2026-11-27

- Approval prompts now report as permission requests (`blockedKind: "permission"`) so terminals with program status can show them as such; Pi older than 1.6.1 ignores the field.

## [0.1.20] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
