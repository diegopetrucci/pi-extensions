# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.47] - 2026-12-31

- **Security:** when the session doesn't trust the project, the child `pi` process is now started with `--no-approve`, including on model fallbacks.
- A model id in your catalog that ends like a thinking level, such as `model:high`, is now used as that model instead of being split, when you name its provider or it is on your current provider.
- A model id containing `/`, such as `openrouter/free` or a gateway model id given without its provider, is now found. If the name starts with an available provider, that provider's models are tried first. If only other providers list the id, it must be listed by just one of them or by your current provider.
- Only the finished reply is used as the answer, not text left over from streaming.
- A reply still marked as pending or deferred is now an error instead of a finished answer.
- The run time shown now covers all model attempts, not only the last one.
- Usage totals now include prompt-cache refresh requests made during a run.
- Reported token and cost totals are added up from their parts when the provider gives no total.

## [0.1.46] - 2026-12-27

- Requires Node.js `^24.24.0 || >=26.15.1`: Node 22 and 25 are no longer supported, and Node 24 must be 24.24.0 or later. After upgrading Node, fully restart Pi (`/reload` keeps the existing process's Node version).
- A child process ended by a signal is now reported as an error, not as an answer.
- A reply cut off at the output limit, or one that ends on a tool call, is now an error instead of a finished answer.
- Only a model-availability error leads to a retry with another model, which can be the session's own even when you chose one.
- An unreadable or malformed preferences file is left alone. Tool calls and preference changes stop, with a message, until you repair it and reload Pi. Before, it was ignored.
- Works when Pi is embedded in another program: the installed Pi CLI is started. Progress shows while the answer is still coming in.
- When the active provider has no suitable model, Oracle says that it uses another provider's.
- Model ladders refreshed for Pi 1.12.0: Claude Opus 5.6 and Sonnet 5.6 rank directly above their 5.5 counterparts on `amazon-bedrock`, `github-copilot` and `radius`. The removed Kimi K2.7 Code entries for Vercel AI Gateway are dropped.
- Automatic model ranking no longer takes snapshot dates, or sizes such as 70B and 128K, for version numbers.

## [0.1.45] - 2026-12-23

- README only: removes a link to the provider matrix doc. No behavior change.

## [0.1.44] - 2026-12-22

- Refreshed the model ladders for Pi 1.11.0: Claude Opus 5.6 now ranks directly above Opus 5.5 on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway`, and Sonnet 5.6 above Sonnet 5.5 on `anthropic` and `vercel-ai-gateway`. Opus 5.6 is now the top pick on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway`.
- GPT-6.3 Astra now ranks above GPT-6.2 Astra on `amazon-bedrock`, `cloudflare-ai-gateway`, `github-copilot` and `radius`, and is now the top pick on `radius`.
- Model ids removed from Pi's catalog are dropped from the ladders.

## [0.1.43] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.42] - 2026-12-18

- Pi 1.10.0 development compatibility (automated checks only; no fleet certification). Model preference ladder ranks GPT-6.3 Astra directly above GPT-6.2 Astra on `openai`, `openai-codex`, `azure`, `opencode`, `openrouter`, and `vercel-ai-gateway`, adds `MiniMax-M4` above M3 on `minimax`, `minimax-cn`, `opencode-go`, `openrouter`, and `vercel-ai-gateway`, ranks `glm-5.4` above `glm-5.3` and `kimi-k3.1-pro` above `kimi-k2.7-code` on Qwen Token Plan (and `-cn`), uses `gemini-4-carbon` instead of `gemini-4-argon` on `radius`, and drops entries removed from the Pi 1.10.0 catalog (`github-copilot` `gemini-4-argon`, `claude-fable-5`, `grok-4.6`, and `kimi-k3`; `minimax-m2.5` on Qwen Token Plan). The new `google-ai-ultra` provider is intentionally left unranked.

## [0.1.41] - 2026-12-03

- Pi 1.8.0 development compatibility (automated checks only; no fleet certification). Model preference ladder drops stale patterns that no longer match the catalog, ranks `glm-5.4` directly above `glm-5.3` on `baseten`, `opencode-go`, `radius`, `openrouter`, and `vercel-ai-gateway`, and uses `zai-glm-5-4` instead of `zai-glm-5-2` on `mistral`.

## [0.1.40] - 2026-11-27

- Model preference ladder is refreshed for the Pi 1.7.0 catalog:
  - Entries removed from the catalog are dropped.
  - `ant-ling` is restored (Ling 3.1 Flash > 3.2 Flash > 3.0 Flash; previously no match on Pi 1.7.0).
  - `glm-5.4` ranks above `glm-5.3` on `zai` and `zai-coding-cn`.
  - Qwen4 Max ranks above the previous top Qwen Max on Qwen Token Plan, `opencode-go`, `together`, and `vercel-ai-gateway`.
  - `together` ranks GLM-5.3 above GLM-5.3-Flash.
  - `opencode` ranks Kimi K3.1 Pro above K3.

## [0.1.39] - 2026-11-22

- Model preference ladder ranks GPT-6.2 Astra and Sol above GPT-6 Astra and GPT-6.1 Sol, drops stale catalog entries, and adds `glm-5.3` and `deepseek-v4.1-flash` (below `deepseek-v4-pro`) on Qwen Token Plan.

## [0.1.38] - 2026-11-17

- OpenRouter and Vercel Sol Pro/Fast variants request xhigh thinking again, instead of falling back to the high default used by base Sol models.
- Batch aliases of base Sol models request high thinking again.
- Refreshed the model preference catalog for Pi 1.5.2: Fable 5.2 ranks above Fable 5.1 (Opus 5.5 still first), Kimi K3.1 Pro ranks above K3 on more providers, new Radius models are included, qwen-token-plan-individual-cn is supported, and models Pi dropped are removed.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
