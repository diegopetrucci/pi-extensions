# Pi 1.12.0 development compatibility record

> Observation date: 2026-12-25.
>
> This is an automated development-compatibility record for moving the root development dependencies to Pi `1.12.0` and refreshing the model preference ladders. It is not visual, interactive, live-provider, fleet, or broader runtime certification. A final code review of the full diff found no blockers and two low-severity findings, both addressed.

## Scope and preserved baseline

- Only the development-dependency baseline moved: `pi-ai`, `pi-coding-agent`, and `pi-tui` are now `^1.12.0` in the root `package.json`, with the lockfile updated.
- Peer ranges, published package versions, and the `.pi-fleet-tested-version` markers are unchanged.
- No fleet, live-provider, Windows, or TUI certification is claimed.
- Historical compatibility records and CHANGELOG files were not edited.

## Investigation

Reproduced on 2026-12-25 in a temporary worktree of `HEAD` with only the new `package.json` and `package-lock.json`:

- typecheck was clean.
- The full suite had 1,897 tests: 1,890 pass, 5 fail, 2 skipped.
  - 3 failures came from Vercel AI Gateway dropping `moonshotai/kimi-k2.7-code` and `moonshotai/kimi-k2.7-code-highspeed` (the stale-pattern test and the oracle and contrarian anchored sibling tests).
  - 2 came from Bedrock Opus 5.6 selection depending on catalog order (the contrarian and code-reviewer cross-provider alias tests).

## Changelog impact review

- **`semver` 7.8.6** clears GHSA-rfgr-cjwv-66j6, which the [1.11.0 record](pi-1.11.0-validation.md) noted as a pre-existing audit finding.
- **`bash` timeout timing, Google AI Ultra sign-in wording, and the Radius MCP install description** need no change here.

## Catalog changes

Changes are in the oracle, contrarian, and code-reviewer extensions and their tests. They apply to all three roles unless noted.

- **Added:**
  - Bedrock: `global.` then `us.` Claude Opus 5.6 above Opus 5.5; `global.` then `us.` Claude Sonnet 5.6, then the unprefixed-pattern `claude-sonnet-5-6`, above Sonnet 5.5.
  - GitHub Copilot and Radius: Opus 5.6 above Opus 5.5, and Sonnet 5.6 above Sonnet 5.5 (oracle and contrarian only; code-reviewer ranks no Sonnet there).
  - Generic contrarian and code-reviewer lists: `global.anthropic.`, `us.anthropic.`, and dotted (`claude-opus-5.6`, `claude-sonnet-5.6`) spellings ahead of the dashed 5.6 pattern, so the Bedrock global ID no longer depends on catalog order.
- **Removed:** the two Vercel AI Gateway `kimi-k2.7-code` patterns (oracle and contrarian). Other providers' entries stay.
- **Top-pick changes:**
  - Bedrock (all three roles): now `global.anthropic.claude-opus-5-6`.
  - GitHub Copilot (oracle, contrarian): Opus 5.5 to 5.6.
  - Code-reviewer on GitHub Copilot, and all three roles on Radius, stay on GPT-6.3 Astra.
- **Deliberately not added:** Kimi K3.2 Flash, Hy4.1, SubQ, Solar, `vercel/auto`, GLM-5.4 on Fireworks and Hugging Face, and batch IDs. No Kimi K3.2 Flash entry was added, but existing unanchored K3 patterns (`kimi-coding`, `opencode-go`, `openrouter`, `vercel-ai-gateway`) can still match it as a fallback when the preferred K3 models are unavailable; anchoring them is left as a follow-up.

## Known gap

`cloudflare-ai-gateway` gained Opus 5.6 and Sonnet 5.6, but its ladder starts with Fable 5.1 and does not name Opus 5.5. This conflicts with the Opus-above-Fable policy. It is pre-existing and was left unchanged.

Catalog assertions cover selection behavior; they do not claim that a selected model was contacted through a live provider.

## Validation

Observed Fri Dec 25 2026 from the repo root in this worktree with the changes uncommitted, on Node `v26.15.1`. `npm run ci` and `git diff --check` were rerun about 20:57 CET after the review fixes; the other rows are from about 20:52 CET.

| Check | Observed result |
| --- | --- |
| `npm ci` | Passed (exit 0; 163 packages added, 198 audited, 0 vulnerabilities). npm warned that install scripts for `glimpseui` and `protobufjs` are not covered by `allowScripts`. |
| `npm audit` | Passed (exit 0; 0 vulnerabilities). |
| Installed versions | `pi-ai`, `pi-coding-agent`, `pi-tui`, and `pi-agent-core` all `1.12.0`; `semver` under `pi-coding-agent` is `7.8.6`. |
| `npm run ci` | Passed (exit 0). Install state matched (129 installed packages, 35 local package entries, 18 optional not installed). Tests: **1,908 total, 1,906 passed, 0 failed, 0 cancelled, 2 skipped**. |
| `git diff --check` | Passed (exit 0). |

## Not run

Live provider or OAuth calls, Windows, interactive or visual TUI sessions, and fleet certification.

A final code review of the full diff found no blockers and two low-severity findings, both addressed.

## Undo guidance

If this compatibility slice is not accepted, a human maintainer should review the VCS diff and use the normal reviewed VCS process to revert the dependency, catalog, test, doc, and `.gnosis` entry changes together, rather than a blanket checkout reset. Then run `npm ci` to restore the installed packages.
