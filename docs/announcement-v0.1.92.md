# Announcement drafts — v0.1.92

## Short

Draft for publication only after successful release verification:

pi-extensions v0.1.92 adds GPT-6.3 Astra support and Pi 1.10.0 compatibility:
- `fast` supports GPT-6.3 Astra for Codex priority and direct OpenAI API Fast (not `/ultrafast`)
- `oracle`, `contrarian`, and `code-reviewer` rank GPT-6.3 Astra above GPT-6.2 Astra and refresh their model ladders
- a double Esc cancels a running `/agent-workflow-audit`
- Bun git installs now run `glimpseui`'s postinstall (thanks @bromoket, #263)

`pi install npm:@diegopetrucci/pi-extensions`

Suggested public title: **GPT-6.3 Astra support and Pi 1.10.0 compatibility**.

This is an unpublished candidate. Do not post this announcement until the protected OIDC workflow succeeds and post-publication verification is complete.

## Packages

- `@diegopetrucci/pi-agent-workflow-audit@0.1.19`
- `@diegopetrucci/pi-code-reviewer@0.1.24`
- `@diegopetrucci/pi-context-inspector@0.1.21`
- `@diegopetrucci/pi-contrarian@0.1.27`
- `@diegopetrucci/pi-fast@0.1.15`
- `@diegopetrucci/pi-oracle@0.1.42`
- `@diegopetrucci/pi-project-mcp-json@0.1.6`
- `@diegopetrucci/pi-token-report@0.1.1`
- `@diegopetrucci/pi-extensions@0.1.92`

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.19"],["@diegopetrucci/pi-code-reviewer","0.1.24"],["@diegopetrucci/pi-context-inspector","0.1.21"],["@diegopetrucci/pi-contrarian","0.1.27"],["@diegopetrucci/pi-fast","0.1.15"],["@diegopetrucci/pi-oracle","0.1.42"],["@diegopetrucci/pi-project-mcp-json","0.1.6"],["@diegopetrucci/pi-token-report","0.1.1"],["@diegopetrucci/pi-extensions","0.1.92"]] -->
