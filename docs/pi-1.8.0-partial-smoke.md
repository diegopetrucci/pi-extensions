# Pi 1.8.0 partial smoke record

> Run date: 2026-12-05. **This is a partial smoke record, not a certification.** Fleet `.pi-fleet-tested-version` markers are unchanged and Pi 1.8.0 fleet certification is NOT claimed. Steps 19–26 were not run.

## Environment and isolation

- Pi 1.8.0 (`~/.local/bin/pi`), isolated `PI_CODING_AGENT_DIR` under `/tmp`.
- Fresh `npm pack` tarballs of the root and all 34 workspaces (35 tarballs) from `main` @ 102cb4b (package code identical to v0.1.91; intervening commits docs-only). The root tarball was installed into a temp prefix; git-footer, claude-fast and openai-fast were installed separately as standalones.
- Model turns used a local Ollama model (qwen3.5:9b, `num_ctx 32768`) as a custom `openai-completions` provider; no real provider credentials.
- Scratch repo: a local clone on a side branch with one uncommitted edit; no commits created.
- Automated: `npm ci` + `npm run ci` passed (1594 pass, 0 fail, 2 skipped).

## Results (steps 1–18)

| Step | Result | Notes |
| --- | --- | --- |
| 1 | PASS | `pi --version` is 1.8.0. |
| 2 | PASS | 35 tarballs; root install has 34 extension dirs and the illustrations skill; standalones installed. |
| 3 | PASS | All 30 root extensions and the skill loaded on startup and `/reload`; only an expected skill-name collision warning with a user-level copy. 22 commands and the expected tools registered (`web_search`/`fetch_url` are internal to `web_scout`; checklist fixed). |
| 4 | PASS | claude-fast, openai-fast, git-footer loaded. |
| 5 | PASS | `/tokens` report written with zero usage and after one turn (2,099 tokens). Auto-open failed once (OS `open` error); clear warning. |
| 6 | PASS | git-footer fullscreen updated on stage and branch switch. |
| 7 | PASS | minimal-footer correct at 80 and 200 columns. |
| 8 | PASS | `/context-cap` status and `/context` report. |
| 9 | PASS | quiet-tools collapse/expand and `[failed]` marker; status wording differs from old checklist (fixed). |
| 10 | PASS | `/review` and `/end-review` summary flow behaved as expected. |
| 11 | PASS | TUI prompts blocked dangerous/protected actions; headless blocked with clear messages. Observation: the model worked around via `rm -r` and a bash heredoc to `.env`, outside the documented named-tool policy. |
| 12 | PASS (TUI) | confirm-destructive and dirty-repo-guard prompted as expected. Headless cancel not verified at runtime (unit tests only). |
| 13 | PASS | Variable expansion in sent message; `!echo` used the built-in shell. |
| 14 | PASS | Exactly one OSC 777 ready notification in tmux passthrough. |
| 15 | PASS | `/brrr` missing/invalid webhook states; value never printed. Operator's real webhook env var leaked into an early session, so real notifications may have been sent (checklist now says to unset it). |
| 16 | PASS | `/fast` session overrides; `/ultrafast` refused on unsupported provider; no settings written. |
| 17 | PASS | `/context-pruning` and `/prune` worked; one manual prune recorded. |
| 17a | PASS | `todo` tool and `/todos` viewer; RPC mode notifies interactive-only. |
| 18 | PASS | Untrusted notice, then connected after `/trust` + `/reload`; project override notice. `--no-extensions` disables Pi 1.8.0's built-in MCP connector (checklist fixed). |

## Not run

Steps 19 (subagent tools), 20 (agent-workflow-audit / `pi.appendUsage`), 21 (Oracle, human), 22 (gnosis), 22a (triage-comments), 23–24 (annotate-git-diff native GUI), 25 (annotate-last-message), 26 (shutdown cleanup). Reasons: local model RAM pressure; no computer-use for native GUI steps.
