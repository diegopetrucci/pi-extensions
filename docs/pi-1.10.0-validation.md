# Pi 1.10.0 development compatibility record

> Observation date: 2026-12-16.
>
> This is an automated development-compatibility record for moving the root development dependencies to Pi `1.10.0`, refreshing the model preference catalogs, and allowing GPT-6.3 Astra in Fast mode. It is not visual, interactive, live-provider, fleet, or broader runtime certification. No final code review is claimed by this record.

## Scope and preserved baseline

- The root development dependency ranges for `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, and `@earendil-works/pi-tui` moved from `^1.8.0` to `^1.10.0`, with the lockfile updated accordingly.
- Published package versions, peer ranges, and the existing `.pi-fleet-tested-version` markers are unchanged. No Pi `1.10.0` fleet certification is claimed and no fleet marker was advanced.
- No live provider, OAuth, Windows, interactive or visual TUI, or fleet validation was performed.
- Prior Pi compatibility records (including `docs/pi-1.8.0-validation.md`) remain historical and were not rewritten. No user settings, credentials, or installed runtime were changed.

## Investigation

With only the development dependencies moved to `1.10.0` (observed 2026-12-16, before any fixes):

- typecheck was clean.
- The full suite had 1,629 tests: 1,624 pass, 3 fail, 2 skipped. All 3 failures were in `test/provider-model-preferences-catalog.test.mjs` and were built-in catalog drift, not behavior regressions:
  - Provider coverage (oracle/contrarian, and code-reviewer): the new built-in provider `google-ai-ultra` had no preference ladder.
  - Stale patterns that no longer match any 1.10.0 catalog model: oracle and contrarian `github-copilot` `gemini-4-argon `, `grok-4.6` and `kimi-k3`; `qwen-token-plan` and `qwen-token-plan-cn` `minimax-m2.5`; `radius` `gemini-4-argon `. Code-reviewer: `github-copilot` `grok-4.6`, `radius` `gemini-4-argon `, and `qwen-token-plan`/`qwen-token-plan-cn` `minimax-m2.5`.

## Changelog impact review

The Pi `1.9.0`, `1.9.1`, and `1.10.0` changelogs were reviewed against the extensions in this repository (verified with `grep` over `extensions/`):

- **Codemode `reachesTools` breaking change, `pi.registerPendingNamespace()` / `pi.getPendingNamespaces()`, `codemode.inlineBudget` default (3000 -> 0), and `api()` lookup.** None of these identifiers is used here, and no extension registers tools late from a `tool_call` handler. No change needed.
- **`pi.getAllTools()` now reports `outputSchema`.** `context-inspector` and `token-report` call `getAllTools`; the field is additive and they are unaffected.
- **System prompt `model` section and the `before_agent_start` / `getSystemPromptOptions` fix.** No extension reads `systemPromptOptions` or `getSystemPromptOptions`. `context-inspector` calls `ctx.getSystemPrompt()` for display only, which now reflects the current model after a switch. No change needed.
- **GPT-6.3 Astra rejects reasoning `none`/`minimal`, so thinking `off` is unavailable.** No extension forces `off` or `minimal` for a reasoning model: the default levels are `xhigh` (oracle; `high` for Sol models), `high` (contrarian, developer, code-reviewer), `medium` (web-scout, diff-summarizer, repo-scout), and `low` (librarian, test-runner), and `off` is used only as the default for non-reasoning models. The delegating extensions (oracle, contrarian, developer, web-scout and others) share a local `clampThinkingLevel` that moves an unsupported explicit level to the nearest supported one, upward first, using the model's `thinkingLevelMap`. Whether an explicit `off`/`minimal` override for GPT-6.3 Astra is clamped depends on Pi's catalog map for that model; this was not exercised with a live model. No change was made.
- **Radius defaults and retired virtual models.** Radius now defaults to `deepseek-v4.1-flash` and the `balanced` virtual model was retired. The preference ladders match concrete model IDs and do not reference `balanced`, `cheap`, or `precise`, so no change was needed beyond the `gemini-4-carbon` slot below.
- **Google AI Ultra sign-in (`/login google-ai-ultra`).** Adds a built-in provider with chat models. It is intentionally left unranked (see below).
- **MCP shutdown fixes and `project-mcp-json`.** These are Pi-side process-lifecycle fixes. `project-mcp-json` does not manage server processes, so no change was needed.
- **Other changes** (llama.cpp thinking levels, rendering performance, session export usage, Qwen Token Plan `off` handling, Radius intro, `AGENTS.md` de-duplication) need no edits.

## Fast outcome

GPT-6.3 Astra is allowed for Codex Fast (`openai-codex`) and direct OpenAI API Fast (`openai`). It is intentionally not allowed for `/ultrafast`: the model page says Ultrafast is unsupported, so the request fails closed, covered by a new test in `test/fast-extension.test.mjs`. Evidence (Codex `models.json` @ 219674a, OpenAI data-residency guide, and the GPT-6.3 Astra model page) is recorded in the evidence bullets of `extensions/fast/README.md`; the allowlists and support lists in that README were updated.

## Catalog changes

The preference catalogs in oracle, contrarian, and code-reviewer, plus `docs/oracle-provider-matrix.md` and the catalog tests, were refreshed:

- **Removed** patterns that no longer match the 1.10.0 catalog: `github-copilot` `gemini-4-argon `, `claude-fable-5`, `grok-4.6` and `kimi-k3` (oracle and contrarian) or `grok-4.6` (code-reviewer); `qwen-token-plan` and `qwen-token-plan-cn` `minimax-m2.5`. The copilot `claude-fable-5` removal was found in final review: only the bare, unanchored `claude-fable-5` pattern was removed, because it only substring-matched `claude-fable-5.2` and the staleness test did not flag it. Exact `claude-fable-5.1 ` stays, since Pi 1.10.0 still has `claude-fable-5.1` and `claude-fable-5.2`.
- **GPT-6.3 Astra added** above GPT-6.2 Astra on `openai`, `openai-codex`, `azure` (and the legacy `azure-openai-responses` alias), `opencode`, `openrouter`, `vercel-ai-gateway`, and in the generic contrarian and code-reviewer fallback lists. No Bedrock IDs were added because the model is not in that catalog.
- **Qwen Token Plan (and `-cn`):** `glm-5.4` above `glm-5.3`, and `kimi-k3.1-pro` above `kimi-k2.7-code`.
- **MiniMax M4 added** above M3 on `minimax`, `minimax-cn`, and `opencode-go`; on `openrouter` and `vercel-ai-gateway` for oracle and contrarian only, because code-reviewer's ladders there lack M3.
- **Radius:** `gemini-4-carbon` takes `gemini-4-argon `'s slot.
- **`google-ai-ultra: []`** is intentionally unranked in all three roles; the provider-coverage test gained an `INTENTIONALLY_UNRANKED_CHAT_PROVIDERS` exception, and the matrix doc records the choice.
- **Deliberately not added:** any `google-ai-ultra` ranking, OpenRouter Claude Mythos 5.x, router/price-tier aliases (`:batch`, `-fast`, `-spot`, `-flex`, `-us`, `-ultra-fast`, `:tee`), and healthcare variants.

Catalog assertions cover selection behavior; they do not claim that a selected model was contacted through a live provider.

## Final automated validation evidence

Observed 2026-12-16 (~21:53Z) from the repo root in this worktree with the uncommitted changes applied (not in a scrubbed sandbox), during the final-validation ticket run (pe-as1n).

| Check | Observed result |
| --- | --- |
| `npm ci` | Passed (161 packages added). npm warned that install scripts for `glimpseui` and `protobufjs` are not covered by `allowScripts`. |
| `npm run preflight:install-state` | Passed (129 installed packages and 35 local package entries matched `package-lock.json`; 18 optional packages not installed). |
| Installed versions of `pi-ai`, `pi-coding-agent`, `pi-tui`, and `pi-agent-core` | All four `1.10.0`. |
| `npm run ci` | Passed (exit 0). Tests: **1,632 total, 1,630 passed, 0 failed, 0 cancelled, 2 skipped**. |
| `npm run format:check` | Passed. |
| `git diff --check` | Passed. |

Not run: live provider or OAuth calls, Windows, interactive or visual TUI sessions, and fleet certification. The `.pi-fleet-tested-version` markers are unchanged.

## Undo guidance

If this compatibility slice is not accepted, a human maintainer should review the VCS diff and use the normal reviewed VCS process to revert the dependency, catalog, Fast, test, and doc changes, rather than a blanket checkout reset. User configuration and credentials were not part of the change set.
