# Announcement drafts — v0.1.96

## Short

Draft for publication only after successful release verification:

pi-extensions v0.1.96:
- security: a crafted `gh` command could get a second command past the read-only guard of `code-reviewer`, `diff-summarizer`, `repo-scout` and `triage-comments`. Please update
- needs Node 24.24+ or 26.15.1+; Node 22 and 25 are no longer supported
- fixes in nearly every extension: cut-off subagent answers are errors, `annotate-git-diff` keeps feedback on refresh, `review` refuses pull request URLs from another repository

`pi install npm:@diegopetrucci/pi-extensions`

Suggested public title: **Security fix for read-only subagents, and Node 24.24 or later**.

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.22`
- `@diegopetrucci/pi-annotate-git-diff@0.1.20`
- `@diegopetrucci/pi-annotate-last-message@0.1.18`
- `@diegopetrucci/pi-brrr@0.1.19`
- `@diegopetrucci/pi-claude-fast@0.1.18`
- `@diegopetrucci/pi-code-reviewer@0.1.28`
- `@diegopetrucci/pi-confirm-destructive@0.1.18`
- `@diegopetrucci/pi-context-cap@0.1.19`
- `@diegopetrucci/pi-context-inspector@0.1.23`
- `@diegopetrucci/pi-contrarian@0.1.30`
- `@diegopetrucci/pi-developer@0.1.4`
- `@diegopetrucci/pi-diff-summarizer@0.1.5`
- `@diegopetrucci/pi-dirty-repo-guard@0.1.17`
- `@diegopetrucci/pi-fast@0.1.18`
- `@diegopetrucci/pi-git-footer@0.1.17`
- `@diegopetrucci/pi-gnosis@0.1.16`
- `@diegopetrucci/pi-illustrations-to-explain-things@0.1.13`
- `@diegopetrucci/pi-inline-bash@0.1.19`
- `@diegopetrucci/pi-librarian@0.1.27`
- `@diegopetrucci/pi-minimal-footer@0.1.30`
- `@diegopetrucci/pi-notify@0.1.24`
- `@diegopetrucci/pi-openai-fast@0.1.20`
- `@diegopetrucci/pi-oracle@0.1.46`
- `@diegopetrucci/pi-permission-gate@0.1.24`
- `@diegopetrucci/pi-project-mcp-json@0.1.9`
- `@diegopetrucci/pi-quiet-tools@0.1.20`
- `@diegopetrucci/pi-repo-scout@0.1.5`
- `@diegopetrucci/pi-review@0.1.21`
- `@diegopetrucci/pi-test-runner@0.1.4`
- `@diegopetrucci/pi-todo@0.1.16`
- `@diegopetrucci/pi-token-report@0.1.3`
- `@diegopetrucci/pi-triage-comments@0.1.24`
- `@diegopetrucci/pi-web-scout@0.1.4`
- `pi-dynamic-context-pruning@0.1.20`
- `@diegopetrucci/pi-extensions@0.1.96`

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.22"],["@diegopetrucci/pi-annotate-git-diff","0.1.20"],["@diegopetrucci/pi-annotate-last-message","0.1.18"],["@diegopetrucci/pi-brrr","0.1.19"],["@diegopetrucci/pi-claude-fast","0.1.18"],["@diegopetrucci/pi-code-reviewer","0.1.28"],["@diegopetrucci/pi-confirm-destructive","0.1.18"],["@diegopetrucci/pi-context-cap","0.1.19"],["@diegopetrucci/pi-context-inspector","0.1.23"],["@diegopetrucci/pi-contrarian","0.1.30"],["@diegopetrucci/pi-developer","0.1.4"],["@diegopetrucci/pi-diff-summarizer","0.1.5"],["@diegopetrucci/pi-dirty-repo-guard","0.1.17"],["@diegopetrucci/pi-fast","0.1.18"],["@diegopetrucci/pi-git-footer","0.1.17"],["@diegopetrucci/pi-gnosis","0.1.16"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.13"],["@diegopetrucci/pi-inline-bash","0.1.19"],["@diegopetrucci/pi-librarian","0.1.27"],["@diegopetrucci/pi-minimal-footer","0.1.30"],["@diegopetrucci/pi-notify","0.1.24"],["@diegopetrucci/pi-openai-fast","0.1.20"],["@diegopetrucci/pi-oracle","0.1.46"],["@diegopetrucci/pi-permission-gate","0.1.24"],["@diegopetrucci/pi-project-mcp-json","0.1.9"],["@diegopetrucci/pi-quiet-tools","0.1.20"],["@diegopetrucci/pi-repo-scout","0.1.5"],["@diegopetrucci/pi-review","0.1.21"],["@diegopetrucci/pi-test-runner","0.1.4"],["@diegopetrucci/pi-todo","0.1.16"],["@diegopetrucci/pi-token-report","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.24"],["@diegopetrucci/pi-web-scout","0.1.4"],["pi-dynamic-context-pruning","0.1.20"],["@diegopetrucci/pi-extensions","0.1.96"]] -->
