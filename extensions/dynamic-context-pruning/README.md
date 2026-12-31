# dynamic-context-pruning

A pi extension that automatically prunes stale, duplicate, and superseded tool-call
content from long-running sessions, gated by a cache-aware net-benefit calculation
so pruning only happens when it's actually worth the prompt-cache cost. Includes a
manual `/prune` picker and a `/context-pruning` status/control command.

This is v1: deterministic, non-agentic strategies only (no model-invoked
compression, no summarization). See [Roadmap](#roadmap) for what a v2 would add
and why it hasn't been built yet.

## Design

- **Non-destructive.** Nothing is ever deleted from the session file. A prune
  replaces a tool result's content (or a tool call's input arguments) with a
  short placeholder string; the original message stays in the transcript and can
  always be restored.
- **Branch-aware.** Prune decisions and restores are persisted as custom session
  entries (`dynamic-context-pruning:decision`, `dynamic-context-pruning:stats`,
  `dynamic-context-pruning:restore`) appended via `pi.appendEntry`. On
  `session_start` and `session_tree`, the extension folds the current branch's
  entries back into in-memory state, so forking/switching branches correctly
  recomputes which decisions are active for that branch.
- **Tombstone-based restore.** Restoring a pruned result doesn't delete the
  original decision entry — it appends a restore entry for that decision's
  idempotency key. The most recent entry (by chronological order) for a given
  key wins when replaying history, so a decision can be pruned, restored, and
  re-pruned any number of times.
- **Recomputed every call, not on a timer.** All three automatic strategies run
  fresh on every `context` event, over the current message array. Pi 0.99's
  `context` hook intentionally receives the mutable conversation without system
  messages; Pi restores its system prompt and tool state after the handler. The
  extension does not try to rebuild that request-only envelope.
- **Canonical picker input.** `/prune` uses Pi's canonical session projection when
  available, so context omissions and replacements, branch selection, and tool
  pairing match the provider-visible conversation. Older hosts retain the raw
  message-entry fallback.
- **Nested calls stay metadata.** Pi records bounded `nestedCalls` metadata on a
  parent tool result, but nested results are not transcript messages. Strategies
  count and prune only the parent transcript tool result; they never materialize
  child entries, double-count child output, or infer complete history from a
  truncated/incomplete record.
- **Persisted decisions remain branch-local.** Saved decisions bypass the cost
  gate and size floor. They apply only while pruning is enabled and the result
  is present, unambiguous and outside the current protections. Automatic duplicate and supersession decisions also require a replacement in the current context. Their saved placeholder is replayed unchanged while the call it names is in context, which keeps the prompt cache; if that call has left, the placeholder is rebuilt to name a remaining replacement and saved again. Repeated call or
  result IDs on the branch stay untouched even when an earlier occurrence is
  hidden by compaction or a context edit.

## Strategies

Three deterministic strategies propose prunes; each can be toggled independently.

### 1. Deduplication (`dedupe`)

If the same tool is called more than once with **canonically identical
arguments**, every occurrence except the newest is proposed for pruning (its
tool result content is replaced with a placeholder pointing at a later
call).

- Canonicalization: JSON keys are recursively sorted before hashing/comparing
  (`{"b":1,"a":2}` and `{"a":2,"b":1}` are the same key). Tool name comparison
  is case-insensitive.
- Only *completed* tool calls (an assistant `toolCall` block with a matching
  `toolResult` message) are considered; in-flight calls are never touched.
- A successful read stays visible unless a later identical read succeeds and covers its delivered range.
- The **newest** occurrence in a duplicate group is always kept in full.

### 2. Error-input purge (`error-purge`)

Once an errored tool call's *input arguments* are older than a configurable
number of turns, they're proposed for pruning (the call's `arguments` are
replaced, not the error message itself).

- Default: `minTurnsOld = 4` — a call must be **strictly older** than 4 turns
  to qualify (eligible at 5+ turns elapsed, not at exactly 4).
- Only applies to tool calls whose result was `isError: true`.
- Configurable per session via `strategy error-purge on|off` and the
  `strategies.errorPurge.minTurnsOld` config field.

### 3. Superseded file operations (`superseded-file-ops`)

When the same file path is read and/or written more than once, older
`read`/`write`/`edit` tool *outputs* for that path can become stale. This
strategy is deliberately conservative — it only proposes a prune when it can
prove the older output is stale, never on a guess:

1. A read is superseded by a **later, successful** read of the same normalized
   path only when the later delivered range fully covers the earlier one.
   An errored read never supersedes anything; a bounded range cannot prove
   coverage of a read to EOF.
2. With no truncation metadata or `truncated: false`, the delivered range keeps
   the argument range (`offset`/`limit`, or the whole file if omitted).
   With `truncated: true` and a positive integer `outputLines`, its end is
   limited to the delivered lines. Any other truncation metadata cannot
   establish coverage, so the strategy skips it.
3. **Any** read of a path (full or partial) is superseded once a **later,
   successful** (non-error) write/edit to that path occurs — the old read is
   now known-stale regardless of range comparisons. An errored later
   write/edit does **not** count, since the file may be unchanged.
4. Older write/edit outputs for a path are superseded by a **later,
   successful** write/edit to that same path. An errored later write/edit
   never supersedes.

The newest operation for a given path (by message order) is never
superseded, regardless of kind. Path extraction accepts `path`, `file_path`,
and `filePath` argument names, matched only against pi's built-in
`read`/`write`/`edit` tools; `bash` file writes are out of scope (this
strategy does not parse shell commands).

## Protections

Before any strategy is allowed to propose a prune, several protections apply:

- **Protected tool names** (case-insensitive, never pruned): `todo`, `task`,
  `subagent`, `agent`, `skill`, `oracle`, `librarian`, `contrarian`,
  `code_reviewer`, `gnosis`, `triage_comments`, `developer`, `diff_summarizer`,
  `repo_scout`, `test_runner`, `web_scout`.
- **Protected path globs** (never pruned if any string argument matches):
  `**/.env`, `**/.env.*`, `**/*.pem`, `**/*.key`, `**/id_rsa*`,
  `**/id_ed25519*`, `**/secrets/**`, `**/*.p12`, `**/*.pfx`.
- **Recency window**: the most recent `recentTurns` conversational turns
  (default `4`) are never touched by any automatic strategy, regardless of
  what they contain.

All three lists/values are configurable (see [Configuration](#configuration)).
A user-set `protections.toolNames` replaces the default list.

## Savings accounting and the net-benefit gate

Every applied decision's estimated token savings are folded into cumulative,
per-strategy stats (`/context-pruning stats`), persisted as
`dynamic-context-pruning:stats` session entries.

Before a *fresh, automatic* prune proposal is actually applied, it must pass a
**cache-aware net-benefit gate**. The intuition: prompt caches are
prefix-matched, so pruning at message position `p` invalidates ("busts") the
cached prefix from `p` onward, exactly once. That's a one-time cost, offset by
a smaller recurring saving on every subsequent call (fewer tokens sent). The
gate models this as a break-even calculation:

```text
penalty          ≈ (1 - r) * tailTokensAfterEarliestChange
recurringSaving  ≈ r * tokensRemoved
breakEvenCalls   =  penalty / recurringSaving
```

Where `r` is `gate.cachedPriceRatio` — the fraction of full price still paid
for cached tokens (default `0.1`, i.e. cached tokens cost ~10% of fresh
tokens). `breakEvenCalls` is how many subsequent LLM calls are needed to
recoup the one-time cache-bust cost via the recurring saving. The gate accepts
a batch of candidates only if `breakEvenCalls` is at most the effective
threshold for the current state (`idle=22`, `mid_loop=1` by default,
calibrated from the representative-corpus benchmark — see the calibration
note under [Configuration](#configuration)).

All candidates proposed in the same `context` call share one cache bust (since
a prompt cache is a single linear prefix), so they're evaluated and
accepted/rejected jointly against the earliest position any of them touches.

Manual prunes via `/prune` bypass the gate entirely — you already decided the
result isn't worth keeping, so there's no threshold to check.

Gate modes (`/context-pruning gate <mode>`):

- `on` (default): reject batches above the threshold.
- `off`: bypass the gate entirely; no cost modelling, everything applies.
- `always-apply`: cost is still modelled (for stats/observability) but nothing
  is ever rejected.

## Commands

### `/prune`

Interactive picker (TUI/RPC) over every prunable tool result in the current
model context:

```text
/prune
```

- Lists active, pending, pruned and restored results. The picker explains
  when a protection or disabled pruning blocks a new decision.
- Confirmation rechecks the projected result and current settings. Savings count
  once per decision key, on the first application to a model request.
- Selecting an active result shows a cost preview (predicted cache-bust
  penalty vs. recurring saving) before you confirm the prune.
- Selecting a pending or pruned result offers to restore it, even while
  pruning is disabled. All automatic strategies leave
  the restored result intact on this branch. Select it again to prune it manually.
- Outside an interactive UI (no `ctx.hasUI`), prints a read-only report of
  prunable results instead.

### `/context-pruning`

```text
/context-pruning status
/context-pruning stats
/context-pruning on
/context-pruning off
/context-pruning toggle
/context-pruning strategy <dedupe|error-purge|superseded-file-ops> on|off
/context-pruning gate <on|off|always-apply>
```

- `status`: enabled state, gate mode/effective per-state thresholds/ratio, per-strategy on/off
  state, protection counts, last call's raw/effective/saved token snapshot,
  and current context usage.
- `stats`: cumulative tokens saved, overall and per strategy.
- `on` / `off` / `toggle`: enable or disable the extension entirely.
- `strategy <name> on|off`: toggle one strategy independently.
- `gate <mode>`: change the net-benefit gate mode at runtime.

Config changes made via `/context-pruning` are persisted to disk (see
[Configuration](#configuration)) and also applied in-memory immediately, even
if the write fails.

## Configuration

Config is stored at:

```text
<pi agent dir>/extensions/dynamic-context-pruning.json
```

It's read once on `session_start` and rewritten whenever `/context-pruning`
mutates it. A missing or unparseable file falls back to defaults; the file is
never required to exist. Full shape, with defaults:

```json
{
  "enabled": true,
  "protections": {
    "toolNames": ["todo", "task", "subagent", "agent", "skill", "oracle", "librarian", "contrarian", "code_reviewer", "gnosis", "triage_comments", "developer", "diff_summarizer", "repo_scout", "test_runner", "web_scout"],
    "pathGlobs": ["**/.env", "**/.env.*", "**/*.pem", "**/*.key", "**/id_rsa*", "**/id_ed25519*", "**/secrets/**", "**/*.p12", "**/*.pfx"],
    "recentTurns": 4
  },
  "thresholds": {
    "minCharsSaved": 200
  },
  "strategies": {
    "dedupe": { "enabled": true },
    "errorPurge": { "enabled": true, "minTurnsOld": 4 },
    "supersededFileOps": { "enabled": true }
  },
  "gate": {
    "mode": "on",
    "cachedPriceRatio": 0.1,
    "breakEvenThreshold": 22,
    "breakEvenThresholdByState": { "idle": 22, "mid_loop": 1 }
  }
}
```

Notes:

- `thresholds.minCharsSaved` is a minimum-size floor enforced against fresh
  **automatic** strategy proposals only, before the net-benefit gate runs: a
  text-only candidate whose raw character savings (original text chars minus
  placeholder chars) fall below this value is dropped up front and never
  reaches gate or batch consideration. A tool-result candidate containing one
  or more image blocks bypasses this raw-text floor (images do not receive
  synthetic character counts) and is evaluated by the existing token-based
  net-benefit gate. Manual prunes (`/prune`) and already-persisted/replayed
  decisions always bypass this floor, same as the gate. Set to `0` to disable
  filtering entirely. This is independent of the net-benefit gate's
  break-even math (`gate.*`), which is a separate, later check on whatever
  survives this floor.
- `gate.breakEvenThresholdByState` lets `idle` vs `mid_loop` agent states use
  different thresholds; `idle` defaults to `22` and
  `mid_loop` defaults to `1`. Real mid-loop/idle detection is wired through
  the `context` event handler: the state is classified straight from the
  message payload —
  `idle` if the most recent relevant message is a user message (this is the
  first LLM call of the turn), `mid_loop` if it's an assistant message or a
  tool result (the agent is iterating mid-turn). The representative-corpus
  benchmark was re-derived against this same
  runtime-observable definition and found the state-split REVERSED from an
  earlier turn-end-based analysis: at r=0.1, `idle` candidates now carry
  essentially all the realized net benefit and `mid_loop` candidates carry
  essentially none. At r=0.1, the measured corpus therefore supports a
  conservative `mid_loop=1` default, while `idle` remains `22`. Mid-loop
  pruning can amortize over enough subsequent calls, but the observed
  candidates did not justify a more permissive threshold. Turn-start
  classification does not imply the provider cache is cold. The reported
  field capture (2026-09-08: a mid_loop prune at `T=22` invalidated 81% of a
  warm request prefix between consecutive LLM calls separated only by a
  toolResult) illustrates cache invalidation, not proof that amortization is
  impossible. Set `mid_loop` back to `22` to restore the old parity behavior.
- `gate.breakEvenThreshold` is a deprecated legacy field retained for
  compatibility. Loaded config always resolves through
  `gate.breakEvenThresholdByState`, so a global-only value (including `0`) has
  no runtime effect, and missing or invalid state values use their existing
  normalized defaults rather than inheriting the global value. Direct callers
  of the exported `resolveBreakEvenThreshold` may still use this field as the
  fallback when they pass an unnormalized gate object. Set explicit per-state
  values instead.
- `gate.breakEvenThreshold`'s default of `22` is calibrated from the
  representative-corpus benchmark at `cachedPriceRatio` r=0.1 (aggressive
  prompt caching, the common case). It is **provider/ratio-
  dependent**. In the **historical, retired turn-end run**, the optimal
  threshold rose as caching got weaker (T=29 at r=0.25, T=54 at r=0.5, T=58
  at r=0.9); these are not current turn-start results. See
  [`docs/v2-design.md` §4](./docs/v2-design.md#4-benchmark-decision-gate).

## Prompt-cache trade-off

Pruning trades a smaller stream of tokens sent on every future call against a
one-time cache-bust cost, because prompt caches match on a strict prefix: any
change to the message stream busts the cached prefix from that point onward
for the next call. This is exactly why the net-benefit gate exists rather than
pruning unconditionally — a prune that happens too late in a session (few
calls left to amortize the one-time cost over) or removes too few tokens
relative to the tail it invalidates can cost *more* than it saves. The gate's
break-even math (above) is the mechanism that keeps pruning net-positive on
average rather than accepting the cache trade-off unconditionally.

`gate.cachedPriceRatio` (`r`) should track your provider's real prompt-cache
pricing:

- **Anthropic** prompt caching: cached reads ~0.1x base input price, plus a
  ~1.25x one-time cache-write premium → `r ≈ 0.1`.
- **Google Gemini** context caching: ~0.25x base input price, plus a
  separate storage/time fee → `r ≈ 0.25`.
- **OpenAI** automatic prompt caching: ~0.5x base input price → `r ≈ 0.5`.
- **No caching** available or enabled → `r → 1`: the cache-bust penalty
  vanishes, so pruning is a pure win regardless of threshold.

Provider pricing drifts — check current price sheets before trusting these
ratios. The penalty math also assumes the cache would still be warm at the
next call; if the provider's cache TTL (e.g. ~5 min default on Anthropic)
elapses between calls, the bust costs nothing and pruning is again a pure
win.

## Benchmark harness

A standalone, read-only offline benchmark replays real (or fixture) pi
session `.jsonl` files through the extension's exported strategy/pipeline/cost
model helpers — it never writes back to a session file or changes runtime
behavior. From a source checkout, the benchmark needs only a supported Node.js
version. Try it on a test fixture from the repository root.

```bash
node extensions/dynamic-context-pruning/scripts/benchmark.mjs test/fixtures/dynamic-context-pruning/range-compression.jsonl --json
```

For your own sessions, pass one or more paths and any benchmark options.

```text
node extensions/dynamic-context-pruning/scripts/benchmark.mjs [paths...] [options]
```

The harness warns and skips files that fail replay or contain no assistant
calls on the active branch. If no usable sessions remain, it exits with
status 1 without printing recommendations, including in JSON mode.

Replay uses the session header’s working directory for relative file paths.
It follows the last entry’s branch and approximates calls from its message
entries. Both replay modes skip branches with `compaction`, `context_edit`
or repeated tool call or result IDs. Those histories need a different view
of visible targets at each call to measure savings reliably. The session
count in the report reflects these exclusions.

Options:

- `--limit N`: only process the first N session files found.
- `--ratio R`: cached-price ratio(s) to model; repeatable and/or
  comma-separated (e.g. `--ratio 0.1,0.2`). Default: `0.1`.
- `--sweep-max N` sets the upper threshold to a positive integer. By default,
  the harness derives the ceiling from the corpus, between 30 and 500.
- `--json`: emit a full machine-readable JSON dump instead of aligned text.
- `--simulate-compression`: additionally SIMULATE v2-style range compression
  (docs/v2-design.md §1/§4 go/no-go evidence) alongside — never mixed into —
  the deterministic results. See below.
- `--sim-summary-fraction F`: summary size as a fraction of range tokens;
  repeatable/comma-separated (e.g. `--sim-summary-fraction 0.1,0.15,0.3`).
  Default: `0.15`.
- `--sim-summary-min-tokens N`: floor on summary tokens regardless of
  fraction. Default: `200`.
- `--sim-summarizer-cost-mult M`: relative per-token price of the summarizer
  call vs. the main model. Default: `1.0` (same per-token price; a
  deliberate simplification that ignores summarizer latency/availability).
- `--sim-min-range-tokens N`: minimum contiguous range size to be
  considered. Default: `2000`.
- `--help`: print usage.

### Compression-simulation mode (`--simulate-compression`)

This is a v2 go/no-go evidence generator that does **not** require building
v2: it identifies plausible v2-style `compress` (range mode) opportunities —
contiguous spans of complete, non-recent, non-protected messages, never
splitting a toolCall/toolResult pair — during the same replay pass, and
models the outcome:

```text
summaryTokens      = max(fraction * rangeTokens, summaryMinTokens)
oneTimeCost        = cacheBustPenalty(earliest range position)
                       + summarizerCostMult * (rangeTokens + summaryTokens)
recurringSaving     = r * (rangeTokens - summaryTokens)
realizedNetBenefit  = actualRemainingCalls * recurringSaving - oneTimeCost
```

If the summary floor exceeds the range size, each remaining call pays for the
extra tokens. A negative recurring saving can never break even.

Each distinct range is recorded once, at the earliest call boundary where it
first exists and meets `--sim-min-range-tokens`. Ranges never overlap each
other. The simulation prices each range independently. A range can contain
deterministic candidates, so adding the two estimates would double count
some savings.

### Reading the results

With no positional paths, it defaults to every `*.jsonl` file found
recursively under `~/.pi/agent/sessions`.

> **Corpus choice matters.** `~/.pi/agent/sessions` (the default) tends to be
> dominated by short orchestrator/delegation sessions, which structurally
> under-report candidates and skew the remaining-calls-after-position
> distribution low. The representative-corpus numbers in [Roadmap](#roadmap)
> instead come from `~/.the-last-harness/agent/sessions` — the harness's own
> longer, tool-heavy agent sessions — which is the corpus to point the
> harness at when re-deriving or sanity-checking the gate default.

The deterministic benchmark models automatic pruning from a clean start.
It uses the prefix before each assistant message and the extension defaults,
ignoring historical manual actions and saved decisions. The gate prices one
batch per call using all fresh savings and the tail from the earliest change.
An accepted target stays claimed across strategies. A rejected target can
return in a later batch, possibly under a different strategy or agent state.

**Predicted** costs use only the current prefix. **Realized** benefit
estimates what would have happened over the recorded calls, including the
call at the decision boundary. The formula is
`actualRemainingCalls * recurringSaving - penalty`. It assumes the same
conversation would have followed a prune.

The JSON `candidates` list and remaining-call distribution track the first
proposal for each target. Each `byRatio` row describes the accepted attempt
or, if the gate never accepted it, the first hypothetical estimate. Members
of a batch share the same break-even point. The report allocates the penalty
in proportion to each member’s token savings. Strategy counts and
`totalTokensRemoved` cover all opportunities, while penalty and benefit
totals include only accepted changes.

The sweep considers every change in realized net benefit from `T=1` through
`maxTested`, including changes after a flat stretch. It reports the smallest
threshold with the highest total in that range. The overall sweep sets both
states to `T`. Each state sweep varies only the named state and keeps the
other at its default. All three measure whole-session benefit, since a
rejection in one state can lead to acceptance in the other. The JSON
`sweepChangesByRatio` records how each session changes the total at each
step. For explicit ceilings above 500, the curve includes only change points
and the endpoint above 500.

The earlier corpus results below predate batch pricing, rejection retries
and these replay exclusions. Re-run the harness on a representative corpus
before using its results to change gate defaults.

## Comparison

- **[opencode-dynamic-context-pruning](https://github.com/Tarquinen/opencode-dynamic-context-pruning) ("pi-dcp" upstream)**:
  the OpenCode plugin this extension takes its name and general problem space
  from. It ships a model-invoked `compress` tool (agentic, nested-summary
  compression), autonomous nudges, manual mode, and a full `/dcp` command
  surface. This extension's v1 implements none of that agentic layer — only
  the deterministic automatic strategies and cache-aware gate, which is the
  subset OpenCode DCP calls its own automatic dedup/error-purge strategies.
  See [Roadmap](#roadmap) for the full parity gap and what would be needed to
  close it.
- **[context-cap](../context-cap)** / **[context-inspector](../context-inspector)**:
  siblings in this repo that address adjacent but different problems.
  `context-cap` shrinks the *effective* model context window so pi's own
  auto-compaction fires earlier; it doesn't remove or alter any content.
  `context-inspector` is a read-only dashboard that shows where context is
  going; it doesn't modify anything either. `dynamic-context-pruning` is the
  only one of the three that actually removes/replaces content from what gets
  sent to the model.

## Roadmap

[`docs/v2-design.md`](./docs/v2-design.md) is the authoritative v2 design
spec: full OpenCode DCP parity, meaning a model-invoked `compress` tool,
nested block summaries, autonomous nudges, manual mode, and the full `/dcp`-
equivalent command surface (decompress/recompress, prompt overrides,
notifications).

**v2 proceeds only if benchmark evidence supports it.** The design doc's
benchmark decision gate requires a meaningfully positive aggregate realized
net benefit, at sufficient candidate volume, with enough remaining-calls
runway per session to plausibly amortize a compression summary's own token
cost — see `docs/v2-design.md` §4 for the exact go/no-go bar.

The **historical, retired turn-end run** of the benchmark harness (over
`~/.the-last-harness/agent/sessions`: 1,390+ session files, 556 gate-eligible
candidates — see the corpus-choice note above) produced the following
figures, preserved as historical context rather than current turn-start
results (see [`docs/v2-design.md` §4](./docs/v2-design.md#4-benchmark-decision-gate)):

- **Candidates and tokens removed by strategy**: `dedupe` 111 candidates /
  93,330 tokens removed; `error-purge` 187 / 28,191; `superseded-file-ops`
  258 / 247,474.
- **Remaining-calls-after-position distribution: p50 = 47, p90 = 156** — far
  more amortization runway than the earlier small-corpus run showed, because
  this corpus is dominated by long, tool-heavy agent sessions rather than
  short orchestrator sessions.

The current turn-start re-derivation has 460 gate-eligible candidates.
Shipped gate defaults remain `idle=22` / `mid_loop=1` (see
[Configuration](#configuration)).

**This reframes, rather than weakens, the case for v2.** Small deterministic
removals (dedupe/error-purge/superseded-file-ops) structurally cannot beat
the cache-bust penalty at r=0.1 — there just isn't enough single-message
token volume in them. If pruning is going to matter economically under
aggressive caching, it has to come from *large* removals: agentic range
compression and nested summaries (the v2 `compress` tool), which remove
orders of magnitude more tokens per operation than these deterministic
strategies do. So this evidence argues *for* prototyping v2 (contingent on
summary quality/hardening work), not against it — v1's mechanical strategies
remain useful as a free, always-on baseline, but they were never going to be
where the real savings live.

## Install

### Standalone npm package

```bash
pi install npm:pi-dynamic-context-pruning
```

### Collection package

```bash
pi install npm:@diegopetrucci/pi-extensions
```

### GitHub package

```bash
pi install git:github.com/diegopetrucci/pi-extensions
```

Then reload pi:

```text
/reload
```

## Notes

- This extension's package name is intentionally unscoped (`pi-dynamic-context-pruning`,
  not `@diegopetrucci/pi-dynamic-context-pruning`), a deliberate deviation from
  this repo's usual package-naming convention.
- Token counts throughout (`status`, `stats`, the benchmark harness) are
  estimates from a simple chars/4-style heuristic, not exact provider token
  counts.

### Comparing savings

The live gate prices the entire set of new automatic decisions in one context update. They share the cost of invalidating the cache after the earliest change. The offline benchmark prices individual decisions to estimate their benefit over later calls. Adding those individual penalties can count the same suffix twice.

The status snapshot compares the current input before and after pruning. Cumulative statistics count each saved decision key once across the branch, including work later restored.
