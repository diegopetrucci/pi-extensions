# Announcement drafts — v0.1.93

## Short

Draft for publication only after successful release verification:

pi-extensions v0.1.93 requires a patched Node.js on Node 26:
- every package now needs Node `>=22.19.0 <26 || >=26.15.1`; Node 26 before 26.15.1 has a critical JSON parser vulnerability
- if you use Node 26, update Node and fully restart Pi (`/reload` keeps the old Node)
- the umbrella now ships the v0.1.92 changes too (GPT-6.3 Astra, Pi 1.10.0 compatibility, double-Esc cancel for `/agent-workflow-audit`, Bun git-install fix by @bromoket, #263), because umbrella 0.1.92 was never published

`pi install npm:@diegopetrucci/pi-extensions`

Suggested public title: **Node 26 security requirement and the v0.1.92 umbrella**.

This is an unpublished candidate. Do not post this announcement until the protected OIDC workflow succeeds and post-publication verification is complete.

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.20`
- `@diegopetrucci/pi-annotate-git-diff@0.1.19`
- `@diegopetrucci/pi-annotate-last-message@0.1.17`
- `@diegopetrucci/pi-brrr@0.1.18`
- `@diegopetrucci/pi-claude-fast@0.1.17`
- `@diegopetrucci/pi-code-reviewer@0.1.25`
- `@diegopetrucci/pi-confirm-destructive@0.1.17`
- `@diegopetrucci/pi-context-cap@0.1.18`
- `@diegopetrucci/pi-context-inspector@0.1.22`
- `@diegopetrucci/pi-contrarian@0.1.28`
- `@diegopetrucci/pi-developer@0.1.2`
- `@diegopetrucci/pi-diff-summarizer@0.1.2`
- `@diegopetrucci/pi-dirty-repo-guard@0.1.16`
- `@diegopetrucci/pi-fast@0.1.16`
- `@diegopetrucci/pi-git-footer@0.1.16`
- `@diegopetrucci/pi-gnosis@0.1.15`
- `@diegopetrucci/pi-illustrations-to-explain-things@0.1.12`
- `@diegopetrucci/pi-inline-bash@0.1.18`
- `@diegopetrucci/pi-librarian@0.1.25`
- `@diegopetrucci/pi-minimal-footer@0.1.29`
- `@diegopetrucci/pi-notify@0.1.23`
- `@diegopetrucci/pi-openai-fast@0.1.19`
- `@diegopetrucci/pi-oracle@0.1.43`
- `@diegopetrucci/pi-permission-gate@0.1.22`
- `@diegopetrucci/pi-project-mcp-json@0.1.7`
- `@diegopetrucci/pi-quiet-tools@0.1.19`
- `@diegopetrucci/pi-repo-scout@0.1.2`
- `@diegopetrucci/pi-review@0.1.20`
- `@diegopetrucci/pi-test-runner@0.1.2`
- `@diegopetrucci/pi-todo@0.1.15`
- `@diegopetrucci/pi-token-report@0.1.2`
- `@diegopetrucci/pi-triage-comments@0.1.21`
- `@diegopetrucci/pi-web-scout@0.1.2`
- `pi-dynamic-context-pruning@0.1.19`
- `@diegopetrucci/pi-extensions@0.1.93`

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.20"],["@diegopetrucci/pi-annotate-git-diff","0.1.19"],["@diegopetrucci/pi-annotate-last-message","0.1.17"],["@diegopetrucci/pi-brrr","0.1.18"],["@diegopetrucci/pi-claude-fast","0.1.17"],["@diegopetrucci/pi-code-reviewer","0.1.25"],["@diegopetrucci/pi-confirm-destructive","0.1.17"],["@diegopetrucci/pi-context-cap","0.1.18"],["@diegopetrucci/pi-context-inspector","0.1.22"],["@diegopetrucci/pi-contrarian","0.1.28"],["@diegopetrucci/pi-developer","0.1.2"],["@diegopetrucci/pi-diff-summarizer","0.1.2"],["@diegopetrucci/pi-dirty-repo-guard","0.1.16"],["@diegopetrucci/pi-fast","0.1.16"],["@diegopetrucci/pi-git-footer","0.1.16"],["@diegopetrucci/pi-gnosis","0.1.15"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.12"],["@diegopetrucci/pi-inline-bash","0.1.18"],["@diegopetrucci/pi-librarian","0.1.25"],["@diegopetrucci/pi-minimal-footer","0.1.29"],["@diegopetrucci/pi-notify","0.1.23"],["@diegopetrucci/pi-openai-fast","0.1.19"],["@diegopetrucci/pi-oracle","0.1.43"],["@diegopetrucci/pi-permission-gate","0.1.22"],["@diegopetrucci/pi-project-mcp-json","0.1.7"],["@diegopetrucci/pi-quiet-tools","0.1.19"],["@diegopetrucci/pi-repo-scout","0.1.2"],["@diegopetrucci/pi-review","0.1.20"],["@diegopetrucci/pi-test-runner","0.1.2"],["@diegopetrucci/pi-todo","0.1.15"],["@diegopetrucci/pi-token-report","0.1.2"],["@diegopetrucci/pi-triage-comments","0.1.21"],["@diegopetrucci/pi-web-scout","0.1.2"],["pi-dynamic-context-pruning","0.1.19"],["@diegopetrucci/pi-extensions","0.1.93"]] -->
