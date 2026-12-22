# Announcement drafts — v0.1.94

## Short

Draft for publication only after successful release verification:

pi-extensions v0.1.94 updates for Pi 1.11.0:
- `oracle`, `contrarian` and `code-reviewer` model ladders rank Claude Opus 5.6 above Opus 5.5 (on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway`) and Sonnet 5.6 above Sonnet 5.5 (on `anthropic` and `vercel-ai-gateway`), and GPT-6.3 Astra above GPT-6.2 Astra on more providers; Opus 5.6 is now the top pick on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway` in `oracle` and `contrarian`
- read-only path guards check both Pi 1.11 and older path interpretations, and no longer block reads in checkouts with an apostrophe in the path
- `developer` write guard fails closed and blocks more symlink escapes; `cwd` accepts the path as written and rejects ambiguous spellings
- `permission-gate` still asks for confirmation on `@.env` and Unicode-space spellings

`pi install npm:@diegopetrucci/pi-extensions`

Suggested public title: **Pi 1.11.0 compatibility, Claude Opus 5.6 rankings, and hardened path guards**.

This is an unpublished candidate. Do not post this announcement until the protected OIDC workflow succeeds and post-publication verification is complete.

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.21`
- `@diegopetrucci/pi-code-reviewer@0.1.26`
- `@diegopetrucci/pi-contrarian@0.1.29`
- `@diegopetrucci/pi-developer@0.1.3`
- `@diegopetrucci/pi-diff-summarizer@0.1.3`
- `@diegopetrucci/pi-fast@0.1.17`
- `@diegopetrucci/pi-librarian@0.1.26`
- `@diegopetrucci/pi-oracle@0.1.44`
- `@diegopetrucci/pi-permission-gate@0.1.23`
- `@diegopetrucci/pi-repo-scout@0.1.3`
- `@diegopetrucci/pi-test-runner@0.1.3`
- `@diegopetrucci/pi-triage-comments@0.1.22`
- `@diegopetrucci/pi-web-scout@0.1.3`
- `@diegopetrucci/pi-extensions@0.1.94`

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.21"],["@diegopetrucci/pi-code-reviewer","0.1.26"],["@diegopetrucci/pi-contrarian","0.1.29"],["@diegopetrucci/pi-developer","0.1.3"],["@diegopetrucci/pi-diff-summarizer","0.1.3"],["@diegopetrucci/pi-fast","0.1.17"],["@diegopetrucci/pi-librarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.44"],["@diegopetrucci/pi-permission-gate","0.1.23"],["@diegopetrucci/pi-repo-scout","0.1.3"],["@diegopetrucci/pi-test-runner","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.22"],["@diegopetrucci/pi-web-scout","0.1.3"],["@diegopetrucci/pi-extensions","0.1.94"]] -->
