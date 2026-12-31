# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.28] - 2026-12-31

- Your global `APPEND_SYSTEM.md` is no longer added to the Librarian's instructions.
- A model id in your catalog that ends like a thinking level, such as `model:high`, is now used as that model instead of being split, when you name its provider or it is on your current provider.
- A model id containing `/`, such as `openrouter/free` or a gateway model id given without its provider, is now found. If the name starts with an available provider, that provider's models are tried first. If only other providers list the id, it must be listed by just one of them or by your current provider.
- Usage totals now include prompt-cache refresh requests made during a run.
- A reply still marked as pending or deferred is now an error instead of a finished answer.

## [0.1.27] - 2026-12-27

- **Security:** its `gh api` check missed write methods in grouped flags (`-iXDELETE`), flags placed before `api`, and commands with a redirection.
- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- A reply cut off at the output limit, or one that ends on a tool call, is now an error instead of a finished answer.
- Each call has ten turns and ten minutes in total, including setup and fallback models.
- Run details count every tool call, not only the recent ones.
- Cached checkouts are kept while a call uses them, and cleanup goes by the newest timestamp, so recently used ones are no longer deleted. Only one call uses the cache at a time; others meanwhile work through the GitHub API and temporary files.
- `model: "auto"` bypasses the saved model for one call. When preferences can't be saved, a warning says that the change holds for this session only.
- With caching off, searches may contain phrases such as `git clone`. Temporary files are removed with the session, and a cache folder at the filesystem root turns caching off.
- Partial usage reports and explicit zero costs are kept.

## [0.1.26] - 2026-12-22

- Read-only path guards now handle Pi 1.11's path reading: Pi 1.11 reads paths as written, without stripping a leading `@` or mapping Unicode spaces, and also tries spelling variants. The guards check both the Pi 1.11 and older Pi interpretations and block the read if either leaves the checkout. Symlinks are resolved the way the filesystem follows them.
- Fixed reads being blocked in checkouts whose path contains an apostrophe. Tests now cover checkouts named `Bob's repo`, `café` and `x AM.y`.

## [0.1.25] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.24] - 2026-11-17

- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
