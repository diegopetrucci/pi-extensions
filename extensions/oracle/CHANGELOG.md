# Changelog

Notable user-facing changes to this package are listed here, newest first.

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
