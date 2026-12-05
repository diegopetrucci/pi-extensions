# Pi 1.8.0 development compatibility record

> Observation date: 2026-12-03.
>
> This is an automated development-compatibility record for moving the root development dependencies to Pi `1.8.0`, refreshing the model preference catalogs, and adding `/review` tree-navigation tests. It is not visual, interactive, live-provider, fleet, or broader runtime certification. No final code review is claimed by this record.

## Scope and preserved baseline

- The root development dependency ranges for `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, and `@earendil-works/pi-tui` moved from `^1.7.0` to `^1.8.0`, with the lockfile updated accordingly.
- Published package versions, peer ranges, and the existing `.pi-fleet-tested-version` markers are unchanged. No Pi `1.8.0` fleet certification is claimed and no fleet marker was advanced.
- No live provider, OAuth, Windows, interactive or visual TUI, or fleet validation was performed.
- Prior Pi compatibility records (including `docs/pi-1.7.0-validation.md`) remain historical and were not rewritten. No user settings, credentials, or installed runtime were changed.

## Investigation

With only the development dependencies moved to `1.8.0` (observed 2026-12-03, before any fixes, in a scratch copy):

- typecheck was clean.
- The full suite had 1,535 tests: 1,530 pass, 3 fail, 2 skipped. All 3 failures were built-in catalog drift (preference patterns, in oracle, contrarian and code-reviewer, that no longer match any 1.8.0 catalog model), not behavior regressions.

## Changelog impact review

The Pi `1.8.0` changelog was reviewed against the extensions in this repository:

- **`getShellConfig` `commandTransport` env, `openrouter-images` rename, `classify()`.** Not used here. No change needed.
- **`SessionManager.open`.** The only caller passes `sessionDir`. No change needed.
- **`/tree` navigation change and `/review`.** Two new tests in `test/review-extension.test.mjs` model the 1.8.0 `navigateTree` semantics, including the command-context behavior: Pi prefills the empty editor with the returned text and emits `session_tree` (which the extension's handler receives) before `navigateTree` returns. They cover a fresh review from a user-message leaf (the extension clears the prefill and keeps `originId`) and a summarized `/end-review` (Pi appends a `branch_summary` at the resolved destination, which becomes the leaf, rather than leaving the origin as the leaf; the review state is cleared on the returned branch). When the origin is a user message, Pi returns to its parent and prefills the message text, which the extension keeps instead of its own follow-up text. No production change was needed. The user-origin `/end-review` test runs in TUI mode with a stubbed summary loader (the interactive wrapper prefills the editor); the assistant-origin test runs in RPC mode, where Pi discards `editorText`. The `code-review` label is modeled as a label entry that becomes the leaf reported in `session_tree`.
- **Tool-result usage / `pi.appendUsage()`.** All subagent tools already report usage in tool results, so `pi.appendUsage()` is not adopted (it would double-count). Auditing this via `/agent-workflow-audit` is noted as a possible follow-up.
- **project-mcp-json.** On Windows, an MCP `command` with embedded arguments (for example `npx -y foo`) now fails after the `cross-spawn` 7.1.2 update. Put arguments in `args`; the extension deliberately does not split commands on spaces. Explicit protocol selection requires native Pi `mcp.json`.
- **Librarian auto-selector.** It ranks by price, so catalog repricing can change its pick. No change needed.
- **Oracle/contrarian transient-error hint.** It does not recognize all newly retried errors (Google `MALFORMED_RESPONSE`, Bedrock "Too many tokens", upstream SSE errors). This is diagnostic drift only; no second retry loop was added.
- **Inherited fixes** (prefilled cursor, `modifyOtherKeys`, EPIPE shutdown, minimatch limit, skill memory, and illustrations `generateImages` via OpenRouter `/images`) need no edits.

## Catalog changes

The preference catalogs in oracle, contrarian, and code-reviewer, plus `docs/oracle-provider-matrix.md` and the model-selection/catalog tests, were refreshed per Diego-approved decisions (2026-12):

- **Removed** every pattern no longer matching the 1.8.0 catalog: Anthropic `claude-sonnet-4-5`; Baseten Nemotron Ultra, `gpt-oss-120b`, DeepSeek V4 Flash 0731 and GLM 5.2 Fast; Google Vertex `gemini-2.5-pro`/`-flash`/`-flash-lite`; Hugging Face GLM 5.1 and Qwen3 235B Thinking; `kimi-k2.7-code` on OpenCode and OpenCode Go; `zai-coding-cn` `glm-5.3-highspeed` and `glm-4.6v`. Bedrock `claude-sonnet-4-5` entries are untouched because the model is still in its catalog. Google `gemini-2.5-*` entries are kept on providers that still carry them.
- **GLM-5.4 added** directly above GLM-5.3 on Baseten, OpenCode Go, Radius, OpenRouter (`z-ai/glm-5.4`) and Vercel AI Gateway (`zai/glm-5.4`), covered by a new catalog test. Code-reviewer received it only on Baseten and OpenCode Go, where its ladder already covers the provider. The zai and zai-coding-cn GLM-5.4 catalog price is now known (1.4/4.4); the matrix doc is updated.
- **Mistral:** `zai-glm-5-4` replaces `zai-glm-5-2`.
- **Deliberately not added** (new in the 1.8.0 catalog): Amazon Ergo, Step-5, Hy4 Flash, NVIDIA `kimi-k3.1-pro` (0/0 price), `~...-latest` aliases, `:tee`/`:free` variants, `-spot`/`-fast` routers, and Radius `gemini-4-neon-fast`. No Fast allowlist changes.

Catalog assertions cover selection behavior; they do not claim that a selected model was contacted through a live provider.

## Ticket-local validation evidence

Observed 2026-12-03 from the repo root in this worktree with the uncommitted changes applied: `npm run format:check` was run for this record (result reported with the ticket). Full-suite validation is deferred to the final-validation ticket.

Not run: live provider or OAuth calls, Windows, interactive or visual TUI sessions, and fleet certification. The `.pi-fleet-tested-version` markers are unchanged.

## Undo guidance

If this compatibility slice is not accepted, a human maintainer should review the VCS diff and use the normal reviewed VCS process to revert the dependency, catalog, test, and doc changes, rather than a blanket checkout reset. User configuration and credentials were not part of the change set.

See `docs/pi-1.8.0-partial-smoke.md` for the partial manual smoke record (steps 1–18 only; no fleet certification).
