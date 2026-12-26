# test-runner

Adds a `test_runner` subagent tool that adapts The Last Harness [`test-runner`](https://github.com/diegopetrucci/the-last-harness/blob/main/agents/subagents/test-runner.md) prompt into a standalone pi extension.

Use it to delegate exact validation commands to an isolated child agent. The subagent runs the steps in order, stops at the first failure, and reports each step as `PASS` or `FAIL` plus an overall result. It reports blockers in the final result and cannot ask follow-up questions.

## Install

### Standalone npm package

```bash
pi install npm:@diegopetrucci/pi-test-runner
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

## `test_runner` tool behavior

The tool accepts:

- `steps` — required, non-empty array of exact shell commands, executed in order
- `context` — optional extra context such as validation scope or known flaky steps
- `cwd` — optional working directory for the steps; defaults to the current session directory

When called, it launches an isolated in-memory child agent with:

- no inherited extensions, skills, prompt templates, themes, context files, or agents files;
- the current session model (no automatic model selection and no persisted `/config` commands);
- `low` thinking, clamped to the model's supported levels;
- only **unrestricted `bash`** plus configured MCP tools (no `read`, `write`, `edit`, `grep`, `find`, or `ls`);
- configured MCP tools (run without confirmation; may have side effects; requires host Pi >=1.0.4; older hosts degrade to no MCP, no error); the global `mcp.json` always applies, and a project `.pi/mcp.json` is loaded only when the host session has already trusted the project.

The child receives a JSON object with the resolved `cwd`, the ordered `steps` array, and optional `context`. Each decoded string in `steps` is one exact command, including any embedded newlines. Context provides background only.

The subagent may install dependencies only as an explicitly assigned step, such as `npm ci` in the example below. It must stop at the first failure and never add an install to fix or retry a failed step. It must also avoid editing files, fixing failures, updating snapshots, staging, committing, or pushing.

The report includes the scope, each step with `PASS`/`FAIL`, the overall result, and skipped steps. The tool appends a run-details suffix with the model, effective thinking level, turn count, tool calls, duration, working directory, and tools used.

## Budgets

Validation can be long, so the budgets are generous: 60 turns, 60 minutes total wall-clock, and a default 30-minute timeout per `bash` call (applied when the model does not set one). Tool use is disabled on the final turn so the subagent can report.

## Guarantees and limitations

- **`bash` is unrestricted and not sandboxed.** The steps run with your permissions, and the subagent could run other commands. The installation and editing rules rely on prompt guidance. Pass only commands you would run yourself. Steps such as `npm ci` can modify the checkout.
- Only `bash` and MCP tools are available; other tool calls are blocked. Configured MCP tools run without confirmation and are limited only by prompt guidance.
- Fail-fast and step order are enforced by the prompt, not by a runtime scheduler.
- If the run times out or fails, steps may have been partially executed.

## Example

```text
Use test_runner with:

{
  "steps": ["npm ci", "npm run typecheck", "npm test"]
}
```
