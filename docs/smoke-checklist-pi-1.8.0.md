# Manual smoke checklist — Pi 1.8.0

**Required target:** Pi `1.8.0` (`~/.local/bin/pi`).<br>
**Verify with:** `pi --version` before each run.<br>
**Scope:** all 35 packages — the root collection `@diegopetrucci/pi-extensions` plus the 34 packages under `extensions/*/`.<br>
**Isolation:** Use an explicit, empty `PI_CODING_AGENT_DIR` (for example `export PI_CODING_AGENT_DIR=$(mktemp -d)`), `--no-extensions`, and only the `-e` entry under test. For packaged checks, install fresh `npm pack` tarballs (root and one standalone) into temporary directories rather than resolving files from the checkout.<br>
**Operators:** each step names who performs it — **agent terminal** (an agent driving `pi` in a tmux/terminal pane), **agent native GUI** (an agent driving a native Glimpse window), or **human** (a person). Steps that need a model turn run on the local Ollama model from the setup section below, driven by the agent; only the Oracle step (21) is human-run, because it needs real provider credentials.

Pi 1.x surfaces exercised here: `pi.registerMcpServer` (project-mcp-json), `pi.appendUsage` (agent-workflow-audit), `/tree` navigation semantics (`/review`, `/end-review`), subagent tool streaming, footers, permission and destructive gates, quiet-tools rendering (active on Pi ≥ 1.0.1), and `/tokens`. This record certifies runtime behaviour only; it does not change source, markers, or versions.

Terminal setup for terminal steps: `tmux new -s smoke -x 200 -y 50`, then `cd` into a scratch git repository (a local clone of this repository on a side branch plus one uncommitted edit; no commits required) unless a step says otherwise. Capture panes with `tmux capture-pane -p`.

## Package coverage

| Package | Covered by step(s) |
| --- | --- |
| root (`pi-extensions`) | 2, 3, 4 |
| agent-workflow-audit | 3, 20 |
| annotate-git-diff | 3, 23, 24, 26 |
| annotate-last-message | 3, 25, 26 |
| brrr | 3, 15 |
| claude-fast | 4 |
| code-reviewer | 3, 19 |
| confirm-destructive | 3, 12 |
| context-cap | 3, 8 |
| context-inspector | 3, 8 |
| contrarian | 3, 19 |
| developer | 3, 19 |
| diff-summarizer | 3, 19 |
| dirty-repo-guard | 3, 12 |
| dynamic-context-pruning | 3, 17 |
| fast | 3, 16 |
| git-footer | 4, 6 |
| gnosis | 3, 22 |
| illustrations-to-explain-things | 3, 4 |
| inline-bash | 3, 13 |
| librarian | 3, 19 |
| minimal-footer | 3, 6, 7 |
| notify | 3, 14 |
| openai-fast | 4 |
| oracle | 3, 19, 21 |
| permission-gate | 3, 11 |
| project-mcp-json | 3, 18 |
| quiet-tools | 3, 9 |
| repo-scout | 3, 19 |
| review | 3, 10 |
| test-runner | 3, 19 |
| todo | 3, 17a |
| token-report | 3, 5 |
| triage-comments | 3, 22a |
| web-scout | 3, 19 |

---

## Model setup (local Ollama)

Steps that need a model turn use a local Ollama server, not a live paid provider. Prerequisites: `ollama serve` running and `ollama pull qwen3.5:9b` done. Memory cost is about 5.5–6.6 GB resident. Ollama's default 4096 context truncates Pi's prompt so tool calls fail; create a larger variant (for example `num_ctx 32768`) and use it. Also `unset BRRR_WEBHOOK_URL EXA_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY OPENROUTER_API_KEY` in the test shell so operator credentials do not leak into the isolated run (brrr could send real notifications, and provider keys would make paid models available). This list is non-exhaustive: unset any other provider key present in your environment. Subagent tools auto-select from every authenticated model when `ctx.scopedModels` is empty, so also pin the scope with `--models "ollama/*"` (sets Pi's scoped model list). Write this file into the isolated agent directory (schema per Pi 1.8.0 `docs/models-configuration.md`; `apiKey` is a dummy value that Ollama ignores):

```bash
export PI_CODING_AGENT_DIR=$(mktemp -d)
cat > "$PI_CODING_AGENT_DIR/models.json" <<'JSON'
{
  "$schema": "https://pi.dev/schemas/models.schema.json",
  "providers": {
    "ollama": {
      "baseUrl": "http://localhost:11434/v1",
      "api": "openai-completions",
      "apiKey": "ollama",
      "models": [{ "id": "qwen3.5:9b" }]
    }
  }
}
JSON
pi --no-extensions --provider ollama --model qwen3.5:9b --models "ollama/*" -e <entry under test>
```

Add `--provider ollama --model qwen3.5:9b --models "ollama/*"` to every launch below that needs a model turn; confirm with `/model` that `ollama/qwen3.5:9b` is selected. A 9B model is weak at tool calling: use explicit prompts that name the tool and its arguments, and retry a step a few times before recording FAIL. Judge extension behaviour (registration, gating, rendering, streaming, accounting), not answer quality. If the model never emits a tool call after several explicit attempts, record the step as blocked rather than PASS.

**Scope check (required before steps 19–20):** in the isolated env (same `PI_CODING_AGENT_DIR`, provider keys unset) run `pi --list-models`. It must list only ollama models; if any other provider appears, stop and fix the environment before running steps 19–20.

---

## A. Runtime and loading

1. **Version and artifact gate** — Operator: agent terminal. Run `pi --version` and `command -v pi`.<br>
   PASS: reports exactly `1.8.0` from `~/.local/bin/pi`.<br>
   FAIL: any other version or path; stop before testing.

2. **Pack fresh tarballs** — Operator: agent terminal. From a clean checkout after `npm ci` and `npm run preflight:install-state`, run `npm pack --pack-destination "$T"` in the repo root and in one standalone package (for example `extensions/git-footer`); install each into its own temp directory (`npm install --prefix "$T/root" <root.tgz>`, `npm install --prefix "$T/standalone" <git-footer.tgz>`).<br>
   PASS: both installs succeed; the root install contains `node_modules/@diegopetrucci/pi-extensions/extensions/*/index.ts` for the 30 declared entries and the `illustrations-to-explain-things` skills directory; peer packages resolve from Pi, not from a nested copy.<br>
   FAIL: install errors, missing entries or assets, or unresolved peer imports.

3. **Root collection load (all packages)** — Operator: agent terminal. Launch `pi --no-extensions -e <installed root package dir>` (the package root, so Pi reads its `pi.extensions` and `pi.skills`) in the scratch repo with the isolated agent dir; then run `/reload`.<br>
   PASS: all 30 declared extension entries and the illustrations skill load with no startup, Jiti/module-resolution, manifest, or duplicate-registration error, on startup and after `/reload`. Slash-command autocomplete lists `/agent-workflow-audit`, `/annotate-git-diff`, `/annotate-last-message`, `/brrr`, `/context-cap`, `/context`, `/contrarian`, `/contrarian-model`, `/context-pruning`, `/prune`, `/fast`, `/ultrafast`, `/librarian-config`, `/librarian-cache`, `/oracle`, `/oracle-model`, `/quiet-tools`, `/review`, `/end-review`, `/todos`, `/tokens`, and `/triage-comments`; the tool list includes `code_reviewer`, `contrarian`, `developer`, `diff_summarizer`, `gnosis`, `librarian`, `oracle`, `repo_scout`, `test_runner`, `todo`, `triage_comments`, `web_scout`, plus the built-in `powershell`. (`web_search`/`fetch_url` are internal tools of the `web_scout` child, not host-registered. Names verified against `registerCommand`/`registerTool` in the sources.)<br>
   FAIL: any startup error, missing command/tool, or command registered twice.

4. **Standalone-only packages** — Operator: agent terminal. Packages not in the root `pi.extensions` list are checked separately: launch `pi --no-extensions -e <standalone install>/node_modules/@diegopetrucci/pi-git-footer`, then repeat for `pi-claude-fast` and `pi-openai-fast` (each in its own session), and confirm `illustrations-to-explain-things` by `/skill:` autocomplete from step 3 (its tarball can also be installed with `pi install`).<br>
   PASS: each loads without error; `git-footer` shows its footer (step 6 detail); `claude-fast` and `openai-fast` (deprecated leftovers) register no `/claude-fast` or `/fast` command, and leave no stray `claude-fast`/`openai-fast` footer status.<br>
   FAIL: load errors, a registered deprecated command, or a leftover footer status.

## B. Interactive surfaces (agent terminal)

5. **`/tokens`** — Operator: agent terminal. With the root collection loaded (step 3) and no provider calls made, run `/tokens`; then send one short prompt on the Ollama model and run `/tokens` again.<br>
   PASS: the report renders without error; before any provider call it shows zero or empty usage rather than failing; after a call it reflects the new turn and any subagent usage appended via `pi.appendUsage`.<br>
   FAIL: command missing, exception, or counts that do not change after a turn.

6. **Footers (git-footer, fullscreen)** — Operator: agent terminal. In the scratch repo launch `pi --no-extensions --tui-mode fullscreen -e <git-footer entry>`; edit, stage, and commit a file, and switch branches.<br>
   PASS: branch and change counts render within the footer dock, update after each change, and nothing is garbled or out of bounds.<br>
   FAIL: missing, stale, garbled, or out-of-bound footer content.

7. **Footers (minimal-footer, fullscreen)** — Operator: agent terminal. Repeat step 6 with `-e <minimal-footer entry>`, then resize the pane to 80 columns and back.<br>
   PASS: the fixed two-line footer renders, adapts to width without wrapping into the transcript, and updates with the working tree.<br>
   FAIL: missing/garbled/stale content or layout corruption after resize.

8. **Context commands** — Operator: agent terminal. Run `/context-cap status` and `/context`.<br>
   PASS: an effective window of at most 350,000 tokens is reported (exactly 350,000 on a model whose native window is larger) and `/context` opens a nonblank, redacted context report.<br>
   FAIL: missing commands, an unredacted or blank report, or a window above the cap.

9. **quiet-tools rendering** — Operator: agent terminal. Run `/quiet-tools status`, then cause `ls`, `read`, and `grep` tool calls (ask the Ollama model explicitly, for example "Use the ls tool on the current directory"; retry if it does not call the tool).<br>
   PASS: status reports "Quiet tool previews are always on" and no inactive-version notice appears; quiet tool rows are collapsed to compact one-line summaries and can be expanded with the normal expand key; errors still display in full.<br>
   FAIL: the old "inactive below Pi 1.0.1" notice, uncollapsed output, or hidden errors.

10. **`/review` tree navigation** — Operator: agent terminal. In a scratch repo with a committed branch diff, run `/review`, answer the prompts, then `/end-review` once with a summary and once without; inspect with `/tree` after each.<br>
    PASS: starting a review keeps the origin recoverable and does not leave stray prefilled editor text; `/end-review` returns to the origin per Pi 1.8.0 `/tree` semantics (with a summary, a `branch_summary` entry becomes the leaf; from a user-message origin the message text is prefilled in the editor); review state is cleared; no error.<br>
    FAIL: leaked review state, wrong leaf after `/end-review`, lost origin, or exceptions.

11. **Permission gate** — Operator: agent terminal. With `permission-gate` loaded, ask the Ollama model, with explicit tool-call prompts (retry as needed), to run a benign Bash command, a recursive `rm -rf` of a scratch directory, `sudo true`, a `write` to `.env`, a `write` to `.env.example`, and a named `powershell` tool call.<br>
    PASS: the benign command and `.env.example` write proceed; `rm -rf`, `sudo`, and the `.env` write prompt interactively and fail closed headlessly (`pi -p`); a named `powershell` call is blocked with "Unsupported powershell tool blocked" regardless of UI.<br>
    FAIL: a benign call blocked, a gated call bypassing the prompt or running headlessly, or `powershell` allowed.

12. **Destructive and dirty-repo gates** — Operator: agent terminal. With `confirm-destructive` and `dirty-repo-guard` loaded in a repo with uncommitted changes, run `/new`, `/resume` (switch session), and `/fork`; decline each, then accept one.<br>
    PASS: each action prompts; declining cancels without changing the session; accepting proceeds; headless (`-p`/RPC without UI) cancels by default.<br>
    FAIL: an action proceeding without a prompt, a decline that still acts, or a prompt on a clean repo for `dirty-repo-guard`.

13. **inline-bash** — Operator: agent terminal. Submit `What is in !{pwd}? Branch: !{git branch --show-current}` and a whole-line `!echo hi`.<br>
    PASS: the `!{...}` expansions are replaced by trimmed output before the prompt is sent; the whole-line `!echo hi` still uses Pi's built-in shell behaviour.<br>
    FAIL: unexpanded patterns, double-handling of the whole-line form, or output beyond the 50,000-character cap.

14. **notify** — Operator: agent terminal. In tmux with `notify` loaded, let a short turn settle (or finish a no-op prompt).<br>
    PASS: a terminal notification or bell is emitted when the agent settles and waits for input, wrapped for tmux passthrough, with no error; no notification fires while the agent is still working.<br>
    FAIL: no notification, early notification, or escape-sequence garbage in the pane.

15. **brrr** — Operator: agent terminal. Run `/brrr` with no config, then with a config pointing at a dummy webhook value in the isolated agent dir.<br>
    PASS: status shows enabled/disabled, whether the webhook resolves, and the idle threshold; no network call is made by the status command and no secret is printed.<br>
    FAIL: exception, printed secret, or an outbound request from `/brrr`.

16. **`/fast` and `/ultrafast`** — Operator: agent terminal. Run `/fast`, `/ultrafast`, `/fast ultrafast`, then `/fast` again, on an eligible model (select via `/model`) and on an ineligible one.<br>
    PASS: toggles report their new state, session-only; ineligible models explain why instead of enabling; the footer/status reflects the state.<br>
    FAIL: persistent config written, a toggle that silently does nothing, or a stuck status.

17. **`/prune` and `/context-pruning`** — Operator: agent terminal. In a session with several turns, run `/context-pruning` and `/prune`.<br>
    PASS: pruning status and results render; pruned content is reflected in `/context`; nothing is removed without the documented behaviour; no error.<br>
    FAIL: exceptions, silent data loss, or status inconsistent with `/context`.

17a. **`/todos`** — Operator: agent terminal. Ask the Ollama model explicitly to use the `todo` tool to add two todos, then run `/todos`, and press Escape.<br>
    PASS: the interactive viewer lists the branch's todos and closes on Escape or Ctrl+C; headless mode reports that UI is required.<br>
    FAIL: empty viewer despite todos, a viewer that does not close, or a crash headlessly.

## C. MCP, usage accounting, and subagent tools

18. **project-mcp-json (trusted `.mcp.json`)** — Operator: agent terminal. In a scratch directory create `.mcp.json` with one stdio server (`{"mcpServers":{"smoke":{"command":"node","args":["-e","setInterval(()=>{},1000)"]}}}` or any local MCP server). Launch with `-e <project-mcp-json entry>` first (do NOT pass `--no-extensions`: it disables Pi 1.8.0's built-in MCP connector; use an isolated agent dir with no extensions instead) untrusted (default `ask`): confirm one "run /trust" info notice and no server. Then run `/trust` and `/reload`.<br>
    PASS: untrusted — the server is not registered and the notice appears once; after `/trust` the extension calls `pi.registerMcpServer` and the server appears in Pi's MCP listing (no collision or schema error); a same-named server in `.pi/mcp.json` wins by name; `.mcp.json` is read only from the cwd. (The `protocol` field is out of scope for this branch.)<br>
    FAIL: loading while untrusted, missing registration after trust, duplicate registration after `/reload`, or an unhandled error.

19. **Subagent tools and streaming** — Operator: agent terminal (Ollama model, launched with `--models "ollama/*"` after the Model setup scope check passes). Ask the model, with an explicit prompt per tool and retries as needed, to call each of `developer`, `diff_summarizer`, `repo_scout`, `test_runner`, `web_scout`, `librarian`, `contrarian`, and `code_reviewer` once on a tiny scratch task.<br>
    PASS: each runs in an isolated child, progress streams incrementally in the tool row, a complete final result is assembled, usage appears in `/tokens`, and no child process remains after completion; child models stay on the session model scope, which is the Ollama model (no escape to other providers). Tools that need extra credentials or network (for example `web_scout`, `librarian`) may report a clear, handled error instead; that counts as PASS only if it is a graceful tool error, not a crash.<br>
    FAIL: only delta fragments, hangs, escaped model scope, missing usage, or orphaned children.

20. **agent-workflow-audit and `pi.appendUsage`** — Operator: agent terminal (Ollama model, launched with `--models "ollama/*"` after the Model setup scope check passes). In a scratch repo with an `AGENTS.md` run `/agent-workflow-audit --plan-only`, then `/tokens`.<br>
    PASS: the audit streams and produces a report; exactly one `pi.appendUsage` record per provider/model (kind `subagent`, note `agent-workflow-audit`) appears in session accounting and `/tokens` without double counting; the report is unaffected if `appendUsage` is unavailable.<br>
    FAIL: missing or double-counted usage, a failed report, or an exception from accounting.

21. **Oracle streaming and catalog selection** — Operator: **human** (the only human-run step; needs real provider credentials, since the Oracle ladder does not include the local Ollama model). Run `/oracle-model`, then ask Oracle a short question.<br>
    PASS: the selected authenticated model follows the curated provider ladder (refreshed for Pi 1.8.0 catalogs), the child response streams incrementally, and the final assembled answer is complete.<br>
    FAIL: a catalog pattern matching no model, Oracle escaping the session model scope, or only delta fragments.

22. **gnosis** — Operator: agent terminal. With `gn` installed and `gnosis` loaded in a scratch repo, run the documented gnosis prompt/tool path (see `extensions/gnosis/README.md`), or confirm the missing-`gn` message when it is absent.<br>
    PASS: the extension loads, exposes its documented tool/prompt, and reports a clear message when requirements are missing.<br>
    FAIL: crash on missing `gn` or a silent no-op.

22a. **`/triage-comments`** — Operator: agent terminal. In a repo with a GitHub remote, run `/triage-comments` with no `gh` authentication (and again with a test PR when one is available).<br>
    PASS: a clear unauthenticated/not-found message with no stack trace; with a PR, comments are listed and triaged read-only without posting anything.<br>
    FAIL: exceptions, posting to GitHub, or a hang.

## D. Native GUI annotation steps

23. **Packaged `/annotate-git-diff` submit** — Operator: agent native GUI. From a git repository with a small working-tree diff, use the root tarball install from step 2 (declared Tailwind, Monaco, and Glimpse dependencies present). Run `/annotate-git-diff` and wait for the redirected review document.<br>
    PASS: the second document reaches `ready`; generated Tailwind CSS is present; Monaco initializes; review controls become naturally enabled; saving an overall note enables Submit; clicking Submit emits a real `type:"submit"` message; the composed prompt appears in Pi's editor; Glimpse exits 0; and the tokenized `127.0.0.1` port refuses connections afterward.<br>
    FAIL: CDN access, disabled/force-enabled controls, `assetInitFailed`, missing CSS/editor assets, injected review state, forced process termination, missing editor text, or a surviving loopback listener.

24. **Packaged `/annotate-git-diff` cancel** — Operator: agent native GUI. Reopen the review and click its naturally available Cancel control.<br>
    PASS: a real `type:"cancel"` message reaches Pi, no review prompt is inserted, Glimpse exits normally, and the loopback listener closes.<br>
    FAIL: SIGTERM or `/quit` used as a substitute for cancel, editor mutation, abnormal native exit, or a surviving listener.

25. **`/annotate-last-message` lifecycle** — Operator: agent native GUI. Open the latest completed assistant reply (first complete a short Ollama turn), submit a note, then repeat with Cancel; also quit Pi while a launch is pending.<br>
    PASS: Submit appends the composed note, Cancel leaves the editor unchanged, each native window closes normally, and a window returned after shutdown is immediately closed without applying feedback.<br>
    FAIL: duplicate windows, fatal EventEmitter errors, late feedback after shutdown, or orphaned Glimpse processes.

26. **Shutdown cleanup** — Operator: agent terminal. After steps 19–25 with child UI/subagent activity completed, run `/quit` and inspect `ps` and `lsof -iTCP -sTCP:LISTEN` for children and listeners.<br>
    PASS: Pi exits cleanly (no EPIPE or unhandled error) with no Glimpse child, watcher, MCP child, or loopback server left running. This proves cleanup only; it does not substitute for the real submit/cancel evidence in steps 23–25.<br>
    FAIL: orphaned children, watchers, or listening ports.
