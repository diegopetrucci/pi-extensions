# Repository Guidelines

Validate with `npm run ci`.

## Sharing types and runtime logic

- Give each contract one source of truth. Infer types from the owning schema, SDK, or function where possible. Extend, narrow, or use `Pick` or `Omit` for variants. Keep runtime checks for untrusted input and older hosts.
- Share definitions and behavior when they represent the same rule and should change together. Keep independently evolving policies and data formats separate, even when their shapes match today.
- Keep extensions independently installable. For code shared across extensions, edit the source under `shared/`, register new consumers in `scripts/sync-shared.mjs`, and run `npm run sync:shared`. Avoid cross-extension imports and hand edits to generated copies.
