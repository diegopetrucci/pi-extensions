# Announcement drafts — v0.1.95

## Short

Draft for publication only after successful release verification:

pi-extensions v0.1.95:
- `project-mcp-json` loads `pi-mcp-adapter` servers from `.mcp.json` (harmless adapter fields such as `lifecycle` and `idleTimeout` are dropped with a warning, and servers with `includeTools`, `excludeTools` or `approveTools` are still skipped)
- heads-up: a top-level `settings.approveTools` other than `false` or `[]` now skips every server in the file, so servers in such files that loaded before stop loading
- `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments` share one read-only bash guard; no behavior change in the commands compared

`pi install npm:@diegopetrucci/pi-extensions`

Suggested public title: **Load pi-mcp-adapter servers from .mcp.json**.

This is an unpublished candidate. Do not post this announcement until the protected OIDC workflow succeeds and post-publication verification is complete.

## Packages

- `@diegopetrucci/pi-code-reviewer@0.1.27`
- `@diegopetrucci/pi-diff-summarizer@0.1.4`
- `@diegopetrucci/pi-oracle@0.1.45`
- `@diegopetrucci/pi-project-mcp-json@0.1.8`
- `@diegopetrucci/pi-repo-scout@0.1.4`
- `@diegopetrucci/pi-triage-comments@0.1.23`
- `@diegopetrucci/pi-extensions@0.1.95`

<!-- prepare-release:packages [["@diegopetrucci/pi-code-reviewer","0.1.27"],["@diegopetrucci/pi-diff-summarizer","0.1.4"],["@diegopetrucci/pi-oracle","0.1.45"],["@diegopetrucci/pi-project-mcp-json","0.1.8"],["@diegopetrucci/pi-repo-scout","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.23"],["@diegopetrucci/pi-extensions","0.1.95"]] -->
