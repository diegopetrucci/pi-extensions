# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.19] - 2026-12-31

- No user-facing changes; the rest is internal.

## [0.1.18] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- Ultrafast turns on, and changes a request, only with configured direct authentication.
- `/ultrafast` help lists the models that are supported.

## [0.1.17] - 2026-12-22

- README only: Claude Opus 5.6 and Sonnet 5.6 are intentionally not Fast-enabled yet; see [#270](https://github.com/diegopetrucci/pi-extensions/issues/270). No behaviour change.

## [0.1.16] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.15] - 2026-12-18

- Fast mode now supports GPT-6.3 Astra for Codex priority and direct OpenAI API fast mode. `/ultrafast` does not support it, because OpenAI does not support Ultrafast for GPT-6.3 Astra; the request fails closed.

## [0.1.14] - 2026-11-22

- Fast mode now supports GPT-6.2 Sol and GPT-6.2 Astra for Codex priority and direct OpenAI API fast mode, and `/ultrafast` supports them on direct OpenAI API keys.

## [0.1.13] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
