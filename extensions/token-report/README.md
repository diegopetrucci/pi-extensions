# token-report

A pi extension that adds `/tokens`, a local HTML report of where the current session's token spend and cost went.

`/tokens` takes no flags. It analyzes the **active session branch only** (sibling branches contribute no spend and no cache-miss baselines; the whole-session entry count is shown separately and labelled), writes one self-contained HTML file with private permissions (`0600` file in a `0700` directory on POSIX; on Windows access depends on the enclosing directory's ACLs; next to the session file when possible, otherwise in the OS temp dir), asks the OS to open it in a browser (interactive TUI only; on Windows it runs `%SystemRoot%\System32\rundll32.exe url.dll,FileProtocolHandler` directly, without `cmd.exe`, so `&`, `%` and similar characters in the path are not interpreted by a shell), and tells you the path. A successful run only means opening was *requested*; the opener does not confirm the browser showed the report, so the path is always shown for manual opening. Delete the directory when you are done. If opening fails, or you are in print/JSON/RPC mode, the path is reported instead (via `ui.notify` when the host has UI, otherwise on stderr — never stdout).

## What it shows

- Primary vs. tool/subagent/extension spend: assistant turns, `cache_warm`, compaction/branch summaries, other `usage` entries by kind (for example `subagent: review-helper`) with provider/model, and tool-result usage, reconciled to a combined total of Pi-native records. Nested spend (for example LLM calls a tool made internally) is shown per tool, from the usage Pi attaches to tool results; it is not attributed to individual agents or subagent runs.
- Per-model and per-provider usage, per-tool call counts, errors, estimated payload size, nested tool-result spend, and observed latency, plus MCP breakdowns.
- Cache read/write share, cache-miss detection with idle gaps, and a per-turn timeline.

## How it differs from `/context`

[`context-inspector`](../context-inspector)'s `/context` shows what fills the *context window* right now. `/tokens` shows what the session has *spent* (tokens and dollars) across all requests.

## Privacy

The report is built from sanitized analysis only: no raw transcript text, raw tool arguments, or raw tool-result payloads are embedded. The report renders only Pi-structural fields (tool names, provider/model ids, usage kind/note, counts, numbers, timestamps, session name/id). Nothing is read from custom entry `data`, `custom_message` `details`, or tool-result `details`/`content`/`arguments`. Tool arguments and result text are read only to estimate size and are never written to the report. It makes no network calls and adds nothing to the model context.

On Windows the opener is `rundll32 url.dll` (ANSI handler), so paths with characters outside the active code page may fail to open; use the printed path to open the file manually.

On macOS/Linux the report file is `0600` in a `0700` directory. On Windows, POSIX modes are not enforced and this extension does not set ACLs (same as `context-inspector`), so user-only access is **not guaranteed** there; the file inherits the permissions of the parent directory.

## What the analyzer accounts for

- Assistant-turn usage per provider/model (`responseModel ?? model`, like Pi), with cache-read/write tokens and cost. Token totals are `input + output + cacheRead + cacheWrite`, not a reported `totalTokens`.
- Every session `usage` entry, not only `cache_warm`. Other kinds are attributed to their provider/model and labelled by kind and note (for example `subagent: agent-workflow-audit`). `cache_warm` entries additionally feed cache-miss baselines.
- Compaction and branch-summary usage.
- Pi-standard `ToolResultMessage.usage`, attributed as nested spend to the tool name. It is the source of truth for tool spend and is shown per tool.
- Estimated per-tool and MCP payload sizes, and observed tool latency.
- Source totals sum each tool's estimated argument and result tokens. Named results count toward their source even when the active branch has no matching call. Only recorded calls increase the call count.

If the session is positioned at the root (null leaf) the report shows zero spend; if the active leaf cannot be found in the session it fails closed, analyzing nothing and saying so in the Scope row. Combined totals follow Pi's own per-record accounting on the active branch. Pi's session totals may also include other branches.

## Provenance

The analyzer is ported from [The Last Harness](https://github.com/diegopetrucci/the-last-harness) (same author, MIT) at commit `4d9568e6`, made generic for any Pi host.

## Install

### Standalone npm package

```bash
pi install npm:@diegopetrucci/pi-token-report
```

### Collection package

```bash
pi install npm:@diegopetrucci/pi-extensions
```

### GitHub package

```bash
pi install git:github.com/diegopetrucci/pi-extensions
```

Inside [The Last Harness](https://github.com/diegopetrucci/the-last-harness), a bundled `/tokens` command may also exist; Pi suffixes duplicate command names (for example `/tokens:1`), so both remain reachable.

Then reload pi:

```text
/reload
```
