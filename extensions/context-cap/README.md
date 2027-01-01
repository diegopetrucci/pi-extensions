# context-cap

A pi extension that has pi compact above 400k context tokens on models with a larger context window, and so avoids the dumb zone.

By default, pi auto-compacts when:

```text
contextTokens > model.contextWindow - reserveTokens
```

This extension changes the active model's in-memory `contextWindow` to:

```text
min(originalContextWindow, 400000 + reserveTokens)
```

So a conversation can hold 400,000 tokens whatever your `reserveTokens` is, and the room kept for the answer comes on top. Only sessions in one process with different reserves can go [further](#process-wide-scope). With pi's default `reserveTokens` of 16,384 the effective window is 416,384. Models that pi already compacts at 400,000 tokens or earlier stay as they are.

## Commands

```text
/context-cap status
/context-cap off
/context-cap on
/context-cap toggle
```

The extension starts enabled by default. `/context-cap off` releases this extension instance's hold; a shared model remains capped while another extension instance still holds it. After `/reload`, `/new`, `/resume`, or `/fork`, a new extension instance starts enabled again.

## Install

### Standalone npm package

```bash
pi install npm:@diegopetrucci/pi-context-cap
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

- This extension mutates only the active model handle's in-memory metadata. It does not edit `models.json` and does not pre-cap every model in the registry.
- The cap applies only when the active model is a physical model with a finite, positive `contextWindow`. Virtual selections and missing/incompatible limits are left unchanged because Pi 0.99 does not expose a routed physical model before compaction.

### Process-wide scope

- The cap is process-wide for physical model objects shared through Pi's `ModelRuntime`, not session-local. Sessions without this extension—including child sessions launched by `code-reviewer`, `agent-workflow-audit`, `librarian`, and `triage-comments` with `noExtensions`—can observe the cap. Concurrent-session isolation is not claimed; this is an accepted Pi 0.99 host/API limitation.
- Sessions in one process with different `reserveTokens` share the window, so the largest reserve decides: 400,000 tokens plus that one. Each can then hold at least 400,000 tokens, or what the model allows, and those with a smaller reserve compact later. `/context-cap status` says where.
- A process-wide `WeakMap` keeps the first holder's original window and reference-counts extension instances. Only the last holder restores it, and only when the current value is still the cap written by the extension. External writes are not overwritten during restore, duplicate release is safe, and restarting the process clears the in-memory coordination. Extension copies with incompatible older state cannot coordinate.

### Settings guard and alternative

- On Pi hosts exposing `getSettings()`, the extension skips the cap whenever `compaction.modelOverrides` contains the active model's key (`provider/model-id`), whatever fields that entry sets; it does not read `reserveTokens` from the override. Otherwise it adds `compaction.reserveTokens`, or the default `16,384`, to the 400,000 tokens, and skips the cap when the model's window isn't larger than that. Hosts without `getSettings()` get the default reserve and no guard. A `reserveTokens` you change while the cap is held counts from the next session start, reload, model switch or `/context-cap on`.
- Pi's provider request path also derives an output-token budget from the effective window (`contextWindow - contextTokens - 4096`, with any provider-specific clamp applied afterward). The cap can therefore reduce response or thinking-token budgets near the limit, in addition to causing earlier compaction; Pi's overflow handling may also treat a request above the effective window as overflow and retry after compaction. Use `/context-cap off` when you need the full model window temporarily.
- As a session-scoped alternative, configure Pi's own `compaction.modelOverrides` instead of this extension. The exact key is `provider/model-id`; for the same 400,000-token threshold on a model with original window `W`, use:

  ```text
  reserveTokens = W - 400000
  ```

  For example, for a 1,000,000-token model:

  ```json
  {
    "compaction": {
      "modelOverrides": {
        "provider/model-id": { "reserveTokens": 600000 }
      }
    }
  }
  ```

  Choose this alternative or the extension; do not combine them. The extension deliberately skips a model with an explicit `modelOverrides` entry, and older extension copies may not detect it.
- The status line, such as `ctx cap 400k/1000k`, shows how many tokens a conversation can hold, and the model's original window. `/context-cap status` reports the process-wide original/effective window, above how many tokens pi compacts, and how many other extension holders still hold the cap. No settings or session files are written by this extension.

### Context limit and footer warning

Minimal Footer's default `DUMB ZONE` warning is also at 400,000 tokens, and shows strictly above it. That is where this extension has pi compact, so with both installed the warning shows at most briefly, until the compaction is done. It still shows when the cap is off or skips the model, when another session's larger `reserveTokens` raises the shared window, when auto-compaction is off, and when a compaction fails. To be warned earlier, set a lower `context.dumbZone.thresholdTokens` in Minimal Footer's configuration; that leaves the cap alone.
