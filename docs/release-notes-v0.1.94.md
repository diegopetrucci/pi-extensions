# Release notes — v0.1.94

## Public title

**Pi 1.11.0 compatibility, Claude Opus 5.6 rankings, and hardened path guards**

## Highlights

- **Claude Opus 5.6 and GPT-6.3 Astra rankings ([#271](https://github.com/diegopetrucci/pi-extensions/pull/271)):** the `oracle`, `contrarian` and `code-reviewer` model ladders rank Claude Opus 5.6 directly above Opus 5.5 on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway`, and Sonnet 5.6 above Sonnet 5.5 on `anthropic` and `vercel-ai-gateway` (plus the generic fallback lists in `contrarian` and `code-reviewer`), and GPT-6.3 Astra above GPT-6.2 Astra on `amazon-bedrock`, `cloudflare-ai-gateway`, `github-copilot` and `radius`. Opus 5.6 is now the top pick on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway` for `oracle` and `contrarian` (and on `anthropic` and `vercel-ai-gateway` for `code-reviewer`); GPT-6.3 Astra is the top pick on `radius` (and on `github-copilot` and `radius` for `code-reviewer`). Model ids removed from Pi's catalog are dropped, and `code-reviewer`'s unanchored `gpt-5` and `o3` `openai` entries are removed.
- **Pi 1.11.0 compatibility ([#271](https://github.com/diegopetrucci/pi-extensions/pull/271), [#272](https://github.com/diegopetrucci/pi-extensions/pull/272)):** Pi 1.11 reads paths as written, without stripping a leading `@` or mapping Unicode spaces, and also tries spelling variants. The read-only path guards in `agent-workflow-audit`, `code-reviewer`, `diff-summarizer`, `librarian`, `repo-scout`, `triage-comments` and `web-scout` now check both the Pi 1.11 and older Pi interpretations and block if either leaves the checkout, and resolve symlinks the way the filesystem follows them. This also fixes reads being blocked in checkouts whose path contains an apostrophe; tests now cover checkouts named `Bob's repo`, `café` and `x AM.y`. `permission-gate` protected-path confirmation covers both the as-written and older resolutions, so `@.env` and Unicode-space spellings still require confirmation; for importers, the exported `resolveToCwd` now follows Pi 1.11 semantics (`@.env` resolves to `<cwd>/@.env`).
- **`developer` write guard and `cwd` handling ([#272](https://github.com/diegopetrucci/pi-extensions/pull/272)):** the write/edit guard fails closed across Pi versions and fixes two symlink escapes, where dangling links whose targets went through symlinked folders could let a write land outside the checkout; symlink loops, and `..` after a missing folder in a link target, are now blocked. The `cwd` parameter of `developer`, `test-runner`, `diff-summarizer`, `repo-scout` and `web-scout` accepts the path as written, falling back to the older `@`-stripped or Unicode-space spelling; when both spellings are different existing directories the call is rejected as ambiguous before anything starts.
- **`fast`:** README only. Claude Opus 5.6 and Sonnet 5.6 are intentionally not Fast-enabled yet; see [#270](https://github.com/diegopetrucci/pi-extensions/issues/270). No behaviour change.
- **Umbrella:** `@diegopetrucci/pi-extensions@0.1.94` bundles the above. The development baseline moves to Pi 1.11.0 (automated checks only; no fleet certification is claimed).

## Scope

Prepared on `release/v0.1.94-prep` from `origin/main` at `8682109`, covering #271 (Pi 1.11.0 compatibility) and #272 (path-guard follow-up). 14 packages are selected: 13 extensions plus the umbrella. `pi-token-report` is unchanged since v0.1.93 and is not selected. No fleet markers change and no fleet certification is claimed. Issue [#268](https://github.com/diegopetrucci/pi-extensions/issues/268) (the `pi-token-report` OIDC failure) is closed: it was fixed on 2026-12-20 by re-creating the expired trusted publisher, but no OIDC publish has verified the fix yet. `pi-token-report` is not selected, so it does not affect this release. Package `CHANGELOG.md` newest entries are the source of truth for user-facing wording.

## Packaging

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

## Validation

Not yet recorded; the final-validation ticket records completed checks here.

## Contributor audit

The range `v0.1.93..8682109` contains #269, #271 and #272. All are repository-owner commits carrying the `Co-authored-by: The Last Harness` tool footer, plus bot activity (coderabbitai, chatgpt-codex-connector). No external human contributor is credited, so the public body omits `## Contributors`. Reaudit through the final tag before publication.

<!-- prepare-release:packages [["@diegopetrucci/pi-agent-workflow-audit","0.1.21"],["@diegopetrucci/pi-code-reviewer","0.1.26"],["@diegopetrucci/pi-contrarian","0.1.29"],["@diegopetrucci/pi-developer","0.1.3"],["@diegopetrucci/pi-diff-summarizer","0.1.3"],["@diegopetrucci/pi-fast","0.1.17"],["@diegopetrucci/pi-librarian","0.1.26"],["@diegopetrucci/pi-oracle","0.1.44"],["@diegopetrucci/pi-permission-gate","0.1.23"],["@diegopetrucci/pi-repo-scout","0.1.3"],["@diegopetrucci/pi-test-runner","0.1.3"],["@diegopetrucci/pi-triage-comments","0.1.22"],["@diegopetrucci/pi-web-scout","0.1.3"],["@diegopetrucci/pi-extensions","0.1.94"]] -->
