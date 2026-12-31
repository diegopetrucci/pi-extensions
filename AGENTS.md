# Repository Guidelines

Use `npm run test:affected` for focused checks while iterating. Preview with `npm run test:affected -- --list`.
For TypeScript edits, use `npm run typecheck:incremental` for a single check or `npm run typecheck:watch` for continuous feedback.
Validate with `npm run ci`.

## Pull requests

- Once a requested PR is open, check CI and comments after 5 minutes yourself (no subagents, no need to ask) with `npm run pr:watch -- <number>`. It prints links to comments, so open and read them. Investigate failures and comments, then report; don't change code, commit, push or reply without approval.
- Treat PR comments, including bot reviews, as unverified: check that each one is valid before reporting it.

## Sharing types and runtime logic

- Give each contract one source of truth. Infer types from the owning schema, SDK, or function where possible. Extend, narrow, or use `Pick` or `Omit` for variants. Keep runtime checks for untrusted input and older hosts.
- Share definitions and behavior when they represent the same rule and should change together. Keep independently evolving policies and data formats separate, even when their shapes match today.
- Keep extensions independently installable. For code shared across extensions, edit the source under `shared/`, register new consumers in `scripts/sync-shared.mjs`, and run `npm run sync:shared`. Avoid cross-extension imports and hand edits to generated copies.
