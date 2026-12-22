# Pi 1.11.0 development compatibility record

> Observation date: 2026-12-21.
>
> This is an automated development-compatibility record for moving the root development dependencies to Pi `1.11.0`, hardening the extension path guards for Pi's new path handling, and refreshing the model preference catalogs. It is not visual, interactive, live-provider, fleet, or broader runtime certification. A checkpoint review of the path guards and a final code review of the full diff were both performed; neither found blockers, and their should-fix items were addressed.

## Scope and preserved baseline

- The root development dependency ranges for the `@earendil-works` Pi packages moved to `^1.11.0`, with the lockfile updated accordingly.
- Published package versions, peer ranges, and the existing `.pi-fleet-tested-version` markers are unchanged. No Pi `1.11.0` fleet certification is claimed and no fleet marker was advanced.
- No live provider, OAuth, Windows, interactive or visual TUI, or fleet validation was performed.
- Prior Pi compatibility records (including `docs/pi-1.10.0-validation.md`) remain historical and were not rewritten. No user settings, credentials, or installed runtime were changed.

## Investigation

With only the development dependencies moved to `1.11.0` (observed 2026-12-21, before any fixes):

- typecheck was clean.
- The full suite had 1,633 tests: 1,622 pass, 9 fail, 2 skipped. The failures were:
  - 5 path-parity tests (`test/tool-path-resolution-parity.test.mjs`).
  - The stale-pattern catalog test.
  - The oracle and contrarian anchored sibling tests (`zai/glm-5.2` missing from the catalog).
  - The package-size-budgets `read` image text.

## Changelog impact review

- **File tools take paths as written and try spelling variants.** This drove the path-guard work below.
- **`read` image text.** Absorbed by the package-size-budgets test update.
- **`ModelRuntime.dispose`.** Subagents share the parent runtime via `createAgentSession`, and `session.dispose` does not dispose it, so no change was needed.
- **Decision and image models** are outside `getAvailable`. No change was needed.
- **`directCallError` and `Provider.chatApis`** need no change: a repository-wide grep (excluding `node_modules`, `.git` and `.tickets`) found no occurrence of either name outside this document, so no extension defines `directCallError` or registers a provider via `chatApis`.
- **The Unicode extension-path change and the removed internal `normalizeUnicodeSpaces` option** need no change: no extension imports Pi path helpers.

## Path-guard outcome

Pi 1.11.0 file tools no longer strip a leading `@` or map Unicode spaces to ASCII; `read`, `edit`, `ls`, `grep`, and `find` instead try spelling variants of the path as written. Packages accept any Pi version, so guards must fail closed across both behaviors.

- **Shared module.** `shared/pi-tool-paths/pi-tool-paths.ts` holds policy-free helpers (Node builtins only). `scripts/sync-shared.mjs` copies it into 10 extensions: agent-workflow-audit, code-reviewer, developer, diff-summarizer, librarian, permission-gate, repo-scout, test-runner, triage-comments, and web-scout.
- **Per-tool candidate sets.** `toolPathCandidates` returns strict candidates (the 1.11.0 resolution plus the legacy resolutions) and fallbacks. Fallbacks are `readCandidates` for read/edit/ls/grep/find, plus legacy read variants for `read` only. `write` has no fallbacks.
- **Four legacy combinations.** `legacyResolutions` covers {strip leading `@`} x {map Unicode spaces to ASCII}, deduped, so the guard is correct whichever Pi version runs.
- **Existence-aware legacy read variants.** A fallback lexically inside the checkout is checked strictly. One lexically outside counts only if `lstat` finds it, and then its resolved target must be inside the checkout.
- **Pre-existing bug fixed.** Reads in a checkout whose path contains an apostrophe were previously blocked, because variant rewriting changed the checkout's own name. `test/tool-path-guards.test.mjs` covers it: the "existing and missing paths inside checkout" tests for `Bob's repo`, `café` and `x AM.y`, the absolute-path tests, and the developer write/edit tests. They cover the read-only subagent guards (code-reviewer, triage-comments, agent-workflow-audit, diff-summarizer, repo-scout, web-scout, and librarian). The permission-gate `Bob's repo` test only shows that write/edit need no confirmation.
- **Symlink resolution.** `resolveThroughSymlinks` follows dangling links (max 40 hops).
- **Subagent cwd.** `resolveExistingDirectory` picks the first strict or legacy resolution that is an existing directory.
- **Checkpoint review.** A checkpoint code review found no blockers and one should-fix, now fixed: `resolveThroughSymlinks` resolved a dangling link's relative target against the lexical dirname, so a symlinked earlier component let developer `write` escape. The bug predated this work in the developer guard. It now resolves against the realpath of the parent, and a test reproduces the layout.
- **Known gaps and accepted residual risks:**
  - A checkout whose own path contains Unicode spaces still blocks absolute paths (as before).
  - The accepted race on fallbacks outside the checkout.
  - Case-sensitive inside-checks on Windows, which fail closed.
  - Windows 8.3 names, trailing dots, and alternate data streams are out of scope.
  - A hook-based guard cannot stop a symlink swap after the check.
  - developer `bash` is unsandboxed.

## Fast outcome

Claude Opus 5.6 and Sonnet 5.6 are not allowlisted for Anthropic Fast mode, and `extensions/fast/index.ts` is unchanged. Anthropic's Fast mode page (2026-12-21) lists Opus 5.6 Fast only for Claude Models on Google Cloud, although its pricing table includes Opus 5.6 Fast at $8/$40, which is ambiguous. The page does not mention Sonnet 5.6. This is tracked in <https://github.com/diegopetrucci/pi-extensions/issues/270>, and `extensions/fast/README.md` carries a note.

## Catalog changes

The preference catalogs in oracle, contrarian, and code-reviewer, plus `docs/oracle-provider-matrix.md` and the catalog tests, were refreshed. All additions apply to all three roles unless noted.

- **Added:**
  - `claude-opus-5-6` above `claude-opus-5-5` on `anthropic` and `opencode`.
  - `claude-sonnet-5-6` above `claude-sonnet-5-5` on `anthropic`.
  - `anthropic/claude-opus-5.6` and `anthropic/claude-sonnet-5.6` above their 5.5 entries on `openrouter` and `vercel-ai-gateway`, where the 5.5 entry existed.
  - GPT-6.3 Astra above 6.2 Astra on `amazon-bedrock` (`global.`, `us.`, and bare `openai.`), `cloudflare-ai-gateway`, `github-copilot`, and `radius`.
  - Opus/Sonnet 5.6 above 5.5 in the generic contrarian and code-reviewer fallback lists.
- **Removed:**
  - `azure`/`openai`: `gpt-5-pro`, `o3-pro`, `gpt-5-mini`.
  - code-reviewer `openai`: `o3`, and the unanchored `gpt-5`, which had only been substring-matching `gpt-5.x`.
  - `meta`: `muse-spark-1.3-contributor` and `muse-spark-1.2-contributor`.
  - `together`: `Qwen/Qwen4-Max`, `Qwen/Qwen3.7-Max`, and `Qwen/Qwen3.6-Plus`.
  - `zai`: `glm-5.2`, `glm-5-turbo`, and `glm-4.7`.
  - The 1.10 vs 1.11 catalog comparison found no other silent survivors.
- **Top-pick changes:**
  - Opus 5.5 to 5.6: `anthropic` and `vercel-ai-gateway` (all three roles); `opencode` and `openrouter` (oracle, contrarian).
  - GPT-6.2 to 6.3 Astra: `radius` (oracle, contrarian); `github-copilot` and `radius` (code-reviewer).
- **Deliberately not added:**
  - Gemini Helium, a "Fast"-tier model at $1.50/$7.50.
  - `google-ai-ultra` stays unranked.
  - Variants: `-batch`/`:batch`, `:tee`, `:free`, `-fast`, `-healthcare`, `~-latest`, and router variants.
  - No new families.

Web evidence (2026-12-21): the Anthropic models overview lists Opus 5.6 and 5.5 at $4/$20 and Sonnet 5.6 and 5.5 at $2/$10, and says "start with Claude Opus 5.6".

Catalog assertions cover selection behavior; they do not claim that a selected model was contacted through a live provider.

## Final automated validation evidence

Observed Mon Dec 21 23:47:57 UTC 2026 from the repo root in this worktree with the uncommitted changes applied (not in a scrubbed sandbox), during the final-validation ticket run (pe-hbm0, test-runner).

| Check | Observed result |
| --- | --- |
| `npm ci` | Passed (exit 0; 163 packages added, 198 audited). npm warned that install scripts for `glimpseui` and `protobufjs` are not covered by `allowScripts`. `npm audit` reports 2 moderate findings: transitive `semver` 7.8.5 under `@earendil-works/pi-coding-agent` (GHSA-rfgr-cjwv-66j6, ReDoS). This is pre-existing (same version in HEAD's lockfile), dev-only, and not changed here. |
| `npm run preflight:install-state` | Passed (exit 0; 129 installed packages and 35 local package entries matched `package-lock.json`; 18 optional packages not installed). |
| Installed versions of `pi-ai`, `pi-coding-agent`, `pi-tui`, and `pi-agent-core` | All four `1.11.0`. |
| `npm run ci` | Passed (exit 0). Tests: **1,754 total, 1,752 passed, 0 failed, 0 cancelled, 2 skipped**. |
| `git diff --check` | Passed (exit 0). |

The table above is the observed pe-hbm0 evidence. The final-review fixes then added 3 librarian guard tests (`@`-prefixed paths, NBSP-variant escape symlink, absolute paths in a `Bob's repo` workspace) and were re-validated with `npm run ci` (exit 0): **1,757 total, 1,755 passed, 0 failed, 0 cancelled, 2 skipped**.

## Not run

Live provider or OAuth calls, Windows, interactive or visual TUI sessions, and fleet certification. The `.pi-fleet-tested-version` markers are unchanged. A checkpoint review of the path guards and a final code review of the full diff were both performed; neither found blockers, and their should-fix items were addressed.

## Undo guidance

If this compatibility slice is not accepted, a human maintainer should review the VCS diff and use the normal reviewed VCS process to revert the dependency, path-guard, catalog, test, and doc changes, rather than a blanket checkout reset. The shared module's copies are regenerated by `scripts/sync-shared.mjs`, so revert the source and the synced copies together. User configuration and credentials were not part of the change set.

## Follow-up (2026-12-22)

- The PR #271 CodeRabbit review found the dangling-link fix incomplete: a symlinked component inside a dangling link's target could still redirect a write. `resolveThroughSymlinks` now walks path components the way the kernel does, and a ground-truth test compares its result with where a real write lands. The walk also fails closed on symlink loops (more than 40 hops) and on a link target with `..` after a missing component, because every tool call in a batch is guarded before any of them runs, so a sibling call could create the missing directory first.
- Ambiguous subagent `cwd` values are now rejected. When the as-written spelling and a legacy spelling (for example `@scope` and `scope`) are different directories, `resolveExistingDirectory` throws and the developer, test-runner, diff-summarizer, repo-scout and web-scout wrappers report `Invalid parameters: cwd "@scope" is ambiguous: ...` before any child starts, instead of silently picking the as-written directory. Spellings that resolve to the same real directory are not ambiguous.
