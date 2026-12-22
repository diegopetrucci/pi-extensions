# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.3] - 2026-12-22

- The write/edit guard now fails closed across Pi versions.
- Fixed two symlink escapes in the write guard, where dangling links whose targets went through symlinked folders could let a write land outside the checkout. Symlink loops, and `..` after a missing folder in a link target, are now blocked.
- The `cwd` parameter accepts the path as written, falling back to the older `@`-stripped or Unicode-space spelling. When both spellings are different existing directories, the call is rejected as ambiguous before anything starts.

## [0.1.2] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.1] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
