# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.21] - 2026-12-31

- No user-facing changes; the rest is internal.

## [0.1.20] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- Refreshing **Uncommitted changes** keeps saved feedback, in a section of its own that warns that locations may be outdated. **Submit** keeps a note that is still open until you save or cancel it, and closing the window recovers it in the editor draft.
- Git timeouts, truncated output, and failures to list files, load branch changes or read the working tree are shown as errors. Before, such a review could look empty or complete.
- Files that were deleted, empty or unreadable are told apart, also for images. File type changes, such as a file becoming a symlink, are listed.
- Renames no longer share a row with a file literally named `a -> b`, a file replaced by a folder stays selectable, and repository paths ending in a space open the right repository.
- Cut keeps the text when the clipboard write fails. Paste waits for slow clipboards, shows errors, and never lands in another field.
- A failure to start the editor is shown, and Submit is disabled.
- Opening a binary file that isn't an image no longer reads all of it.
- Branch reviews compare with the tracked upstream also when its name ends with the local branch's name.

## [0.1.19] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.18] - 2026-11-17

- git commands now time out after 30s and clipboard commands after 5s, instead of hanging Pi.
- A git timeout now fails the review with a timeout error instead of looking like an empty diff.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
