# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.21] - 2026-12-31

- A successful read is now pruned as a duplicate only when a later identical read succeeded and delivered at least as much of the file. A newer failed or shorter read doesn't undo an earlier one that did.
- A saved automatic duplicate or superseded-file decision applies only while a replacement is still in the current context. Otherwise the original result is sent again. Its placeholder stays unchanged while the call it names is in context, and is rewritten only once that call has left.
- A read whose `offset` or `limit` isn't a positive whole number no longer counts towards one read covering another, so identical successful reads with such a range (for example `offset: 0`) are no longer treated as duplicates.
- File operations that spell the same path differently, such as with `~` or a `file://` URL, are matched as Pi's tools resolve them.
- The offline benchmark no longer needs the Pi SDK installed.

## [0.1.20] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- A result you restore in `/prune` stays restored: another strategy no longer hides it again.
- Reused tool call IDs are left alone, and nested paths are protected.
- Automatic decisions that couldn't be saved are retried on the same branch. A manual prune or restore that fails changes nothing and shows a warning. Savings are counted once, when a change is applied.
- Saved decisions that don't match their key are skipped. Older valid ones keep working.
- The benchmark prices each batch once, uses the session's own folder, skips histories it can't measure, and stops without a recommendation when no usable session remains. Runtime defaults are unchanged.
- `/prune` shows decisions that aren't applied yet, says why a protected result can't be pruned, and restores saved decisions also while pruning is off. It no longer prunes by hand while pruning is off.

## [0.1.19] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.18] - 2026-11-17

- Corrected a misleading code comment about read range coverage; no behavior change.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
