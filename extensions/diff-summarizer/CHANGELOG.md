# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.6] - 2026-12-31

- Usage totals now include prompt-cache refresh requests made during a run.
- A reply still marked as pending or deferred is now an error instead of a finished answer.

## [0.1.5] - 2026-12-27

- **Security:** a crafted `gh` command could get a second command past the read-only bash guard, which then ran. The guard now passes on exactly the command it checked. Please update.
- **Security:** `git` and `gh` commands no longer run programs named in the repository's git configuration, such as filters and merge drivers. `gh api` allows only GET and HEAD, also when flags are grouped or come before `api`. Refused now: `git describe --dirty` and `--broken`, options that look into submodules, long `git cat-file` options and grouped `gh api` flags. `git` and `gh` are also refused when the git configuration can't be read or overridden safely, and Git no longer fetches missing objects in partial clones. `git status` and `git diff` no longer show uncommitted changes inside submodules.
- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- A reply cut off at the output limit, or one that ends on a tool call, is now an error instead of a finished answer.
- The turn and time limits now cover the whole run, including setup and retries, and cancelling during setup stops it.
- Run details count every tool call, not only the recent ones. The progress preview shows only the current message.
- File reads work when the checkout is the filesystem root.
- A cancelled run stays cancelled when a last reply still arrives. Tokens and costs are added up from their parts when the provider gives no total.

## [0.1.4] - 2026-12-23

- The read-only bash guard now comes from a shared module. Internal refactor: allow/block decisions and block messages matched the previous release on all 458 commands compared.

## [0.1.3] - 2026-12-22

- Read-only path guards now handle Pi 1.11's path reading: Pi 1.11 reads paths as written, without stripping a leading `@` or mapping Unicode spaces, and also tries spelling variants. The guards check both the Pi 1.11 and older Pi interpretations and block the read if either leaves the checkout. Symlinks are resolved the way the filesystem follows them.
- Fixed reads being blocked in checkouts whose path contains an apostrophe. Tests now cover checkouts named `Bob's repo`, `café` and `x AM.y`.
- The `cwd` parameter accepts the path as written, falling back to the older `@`-stripped or Unicode-space spelling. When both spellings are different existing directories, the call is rejected as ambiguous before anything starts.

## [0.1.2] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.1] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
