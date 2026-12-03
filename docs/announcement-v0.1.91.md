# Announcement drafts — v0.1.91

## Short

Draft for publication only after successful release verification:

pi-extensions v0.1.91 adds `/tokens` token-spend reports and audit spend tracking:
- new `token-report` extension: `/tokens` generates a private local HTML report of the current session's token spend by model, tool, usage entry, and cache miss
- `/agent-workflow-audit` now records its audit child session's token spend in the parent session, so it shows in the footer cost and `/session` totals

`pi install npm:@diegopetrucci/pi-extensions`

Suggested public title: **`/tokens` token-spend reports and audit spend tracking**.

This is an unpublished candidate. Do not post this announcement until the protected OIDC workflow succeeds and post-publication verification is complete.

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.18`
- `@diegopetrucci/pi-token-report@0.1.0`
- `@diegopetrucci/pi-extensions@0.1.91`

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.18"],["@diegopetrucci/pi-token-report","0.1.0"],["@diegopetrucci/pi-extensions","0.1.91"]] -->
