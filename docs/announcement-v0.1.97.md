# Announcement drafts — v0.1.97

## Short

Draft for publication only after successful release verification:

pi-extensions v0.1.97:
- security: if you use `notify` or `brrr`, a repository with a project config file for them could run commands or redirect your notifications. Please update
- breaking: project `notify.json` and `brrr.json` are no longer read; move your settings to the global files in `~/.pi/agent/extensions/`
- also: `oracle`, `contrarian` and `dirty-repo-guard` are safer in untrusted repositories, and notifications show the session's name and the start of the answer

`pi install npm:@diegopetrucci/pi-extensions`

Suggested public title: **Security fix: repositories can no longer run commands through notify**.

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.23`
- `@diegopetrucci/pi-annotate-git-diff@0.1.21`
- `@diegopetrucci/pi-annotate-last-message@0.1.19`
- `@diegopetrucci/pi-brrr@0.1.20`
- `@diegopetrucci/pi-claude-fast@0.1.19`
- `@diegopetrucci/pi-code-reviewer@0.1.29`
- `@diegopetrucci/pi-confirm-destructive@0.1.19`
- `@diegopetrucci/pi-context-cap@0.1.20`
- `@diegopetrucci/pi-context-inspector@0.1.24`
- `@diegopetrucci/pi-contrarian@0.1.31`
- `@diegopetrucci/pi-developer@0.1.5`
- `@diegopetrucci/pi-diff-summarizer@0.1.6`
- `@diegopetrucci/pi-dirty-repo-guard@0.1.18`
- `@diegopetrucci/pi-fast@0.1.19`
- `@diegopetrucci/pi-git-footer@0.1.18`
- `@diegopetrucci/pi-gnosis@0.1.17`
- `@diegopetrucci/pi-inline-bash@0.1.20`
- `@diegopetrucci/pi-librarian@0.1.28`
- `@diegopetrucci/pi-minimal-footer@0.1.31`
- `@diegopetrucci/pi-notify@0.1.25`
- `@diegopetrucci/pi-openai-fast@0.1.21`
- `@diegopetrucci/pi-oracle@0.1.47`
- `@diegopetrucci/pi-permission-gate@0.1.25`
- `@diegopetrucci/pi-project-mcp-json@0.1.10`
- `@diegopetrucci/pi-quiet-tools@0.1.21`
- `@diegopetrucci/pi-repo-scout@0.1.6`
- `@diegopetrucci/pi-review@0.1.22`
- `@diegopetrucci/pi-test-runner@0.1.5`
- `@diegopetrucci/pi-todo@0.1.17`
- `@diegopetrucci/pi-token-report@0.1.4`
- `@diegopetrucci/pi-triage-comments@0.1.25`
- `@diegopetrucci/pi-web-scout@0.1.5`
- `pi-dynamic-context-pruning@0.1.21`
- `@diegopetrucci/pi-extensions@0.1.97`

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.23"],["@diegopetrucci/pi-annotate-git-diff","0.1.21"],["@diegopetrucci/pi-annotate-last-message","0.1.19"],["@diegopetrucci/pi-brrr","0.1.20"],["@diegopetrucci/pi-claude-fast","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.29"],["@diegopetrucci/pi-confirm-destructive","0.1.19"],["@diegopetrucci/pi-context-cap","0.1.20"],["@diegopetrucci/pi-context-inspector","0.1.24"],["@diegopetrucci/pi-contrarian","0.1.31"],["@diegopetrucci/pi-developer","0.1.5"],["@diegopetrucci/pi-diff-summarizer","0.1.6"],["@diegopetrucci/pi-dirty-repo-guard","0.1.18"],["@diegopetrucci/pi-fast","0.1.19"],["@diegopetrucci/pi-git-footer","0.1.18"],["@diegopetrucci/pi-gnosis","0.1.17"],["@diegopetrucci/pi-inline-bash","0.1.20"],["@diegopetrucci/pi-librarian","0.1.28"],["@diegopetrucci/pi-minimal-footer","0.1.31"],["@diegopetrucci/pi-notify","0.1.25"],["@diegopetrucci/pi-openai-fast","0.1.21"],["@diegopetrucci/pi-oracle","0.1.47"],["@diegopetrucci/pi-permission-gate","0.1.25"],["@diegopetrucci/pi-project-mcp-json","0.1.10"],["@diegopetrucci/pi-quiet-tools","0.1.21"],["@diegopetrucci/pi-repo-scout","0.1.6"],["@diegopetrucci/pi-review","0.1.22"],["@diegopetrucci/pi-test-runner","0.1.5"],["@diegopetrucci/pi-todo","0.1.17"],["@diegopetrucci/pi-token-report","0.1.4"],["@diegopetrucci/pi-triage-comments","0.1.25"],["@diegopetrucci/pi-web-scout","0.1.5"],["pi-dynamic-context-pruning","0.1.21"],["@diegopetrucci/pi-extensions","0.1.97"]] -->
