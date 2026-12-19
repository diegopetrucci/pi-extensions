This release requires a patched Node.js on Node 26 (26.15.1 or later) across all packages, and ships the v0.1.92 changes through the umbrella package for the first time, because `@diegopetrucci/pi-extensions@0.1.92` was never published.

## Highlights

- **Node 26 security requirement:** Node 26 before 26.15.1 has a critical JSON parser vulnerability ([Node.js advisory](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability)). Every package's `engines.node` is now `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, and Node 26 requires 26.15.1 or later. If you use Node 26, upgrade Node and fully restart Pi, because `/reload` keeps the existing process's Node version ([#266](https://github.com/diegopetrucci/pi-extensions/pull/266)).
- **The umbrella now ships v0.1.92's changes:** `@diegopetrucci/pi-extensions@0.1.92` was not published, so `@diegopetrucci/pi-extensions@0.1.93` is the first umbrella release to include them. The v0.1.92 package versions were published individually; see the [v0.1.92 release](https://github.com/diegopetrucci/pi-extensions/releases/tag/v0.1.92) for the full notes. In short: GPT-6.3 Astra support in `fast` and the `oracle`, `contrarian`, and `code-reviewer` model ladders with Pi 1.10.0 development compatibility, double-Esc cancellation of `/agent-workflow-audit`, a shell-free Windows report opener for `context-inspector` and `token-report`, `project-mcp-json` support for Pi 1.8.0's MCP `protocol` field, and Bun git installs that run `glimpseui`'s postinstall.

## Contributors

- [@bromoket](https://github.com/bromoket) fixed Bun git installs by trusting `glimpseui` so its postinstall runs ([#263](https://github.com/diegopetrucci/pi-extensions/pull/263)), which the umbrella ships for the first time in this release.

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

## Install

```bash
pi install npm:@diegopetrucci/pi-extensions
```

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.20"],["@diegopetrucci/pi-annotate-git-diff","0.1.19"],["@diegopetrucci/pi-annotate-last-message","0.1.17"],["@diegopetrucci/pi-brrr","0.1.18"],["@diegopetrucci/pi-claude-fast","0.1.17"],["@diegopetrucci/pi-code-reviewer","0.1.25"],["@diegopetrucci/pi-confirm-destructive","0.1.17"],["@diegopetrucci/pi-context-cap","0.1.18"],["@diegopetrucci/pi-context-inspector","0.1.22"],["@diegopetrucci/pi-contrarian","0.1.28"],["@diegopetrucci/pi-developer","0.1.2"],["@diegopetrucci/pi-diff-summarizer","0.1.2"],["@diegopetrucci/pi-dirty-repo-guard","0.1.16"],["@diegopetrucci/pi-fast","0.1.16"],["@diegopetrucci/pi-git-footer","0.1.16"],["@diegopetrucci/pi-gnosis","0.1.15"],["@diegopetrucci/pi-illustrations-to-explain-things","0.1.12"],["@diegopetrucci/pi-inline-bash","0.1.18"],["@diegopetrucci/pi-librarian","0.1.25"],["@diegopetrucci/pi-minimal-footer","0.1.29"],["@diegopetrucci/pi-notify","0.1.23"],["@diegopetrucci/pi-openai-fast","0.1.19"],["@diegopetrucci/pi-oracle","0.1.43"],["@diegopetrucci/pi-permission-gate","0.1.22"],["@diegopetrucci/pi-project-mcp-json","0.1.7"],["@diegopetrucci/pi-quiet-tools","0.1.19"],["@diegopetrucci/pi-repo-scout","0.1.2"],["@diegopetrucci/pi-review","0.1.20"],["@diegopetrucci/pi-test-runner","0.1.2"],["@diegopetrucci/pi-todo","0.1.15"],["@diegopetrucci/pi-token-report","0.1.2"],["@diegopetrucci/pi-triage-comments","0.1.21"],["@diegopetrucci/pi-web-scout","0.1.2"],["pi-dynamic-context-pruning","0.1.19"],["@diegopetrucci/pi-extensions","0.1.93"]] -->
