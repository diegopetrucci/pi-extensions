# Changelog

Notable user-facing changes to this package are listed here, newest first.

## [0.1.27] - 2026-12-23

- The read-only bash guard now comes from a shared module. Internal refactor: allow/block decisions and block messages matched the previous release on all 458 commands compared.

## [0.1.26] - 2026-12-22

- Refreshed the model ladders for Pi 1.11.0: Claude Opus 5.6 ranks directly above Opus 5.5 on `anthropic`, `opencode`, `openrouter` and `vercel-ai-gateway`, and Sonnet 5.6 above Sonnet 5.5 on `anthropic` and `vercel-ai-gateway`. Both are also ranked in the generic fallback list. Opus 5.6 is now the top pick on `anthropic` and `vercel-ai-gateway`.
- GPT-6.3 Astra now ranks above GPT-6.2 Astra on `amazon-bedrock`, `cloudflare-ai-gateway`, `github-copilot` and `radius`, and is now the top pick on `github-copilot` and `radius`. The unanchored `gpt-5` and `o3` `openai` entries are removed.
- Model ids removed from Pi's catalog are dropped from the ladders.
- Read-only path guards now handle Pi 1.11's path reading: Pi 1.11 reads paths as written, without stripping a leading `@` or mapping Unicode spaces, and also tries spelling variants. The guards check both the Pi 1.11 and older Pi interpretations and block the read if either leaves the checkout. Symlinks are resolved the way the filesystem follows them.
- Fixed reads being blocked in checkouts whose path contains an apostrophe. Tests now cover checkouts named `Bob's repo`, `café` and `x AM.y`.

## [0.1.25] - 2026-12-19

- Requires Node.js `>=22.19.0 <26 || >=26.15.1`: Node 22.19+ and below 26 remain supported, while Node 26 must be 26.15.1 or later because earlier Node 26 releases have a critical JSON parser vulnerability. Users on Node 26 should update Node and fully restart Pi (`/reload` keeps the existing process's Node version).

## [0.1.24] - 2026-12-18

- Pi 1.10.0 development compatibility (automated checks only; no fleet certification). Model preference ladder ranks GPT-6.3 Astra directly above GPT-6.2 Astra on `openai`, `openai-codex`, `azure`, `opencode`, `openrouter`, and `vercel-ai-gateway` and in the generic fallback list, adds `MiniMax-M4` above M3 on `minimax`, `minimax-cn`, and `opencode-go`, ranks `glm-5.4` above `glm-5.3` and `kimi-k3.1-pro` above `kimi-k2.7-code` on Qwen Token Plan (and `-cn`), uses `gemini-4-carbon` instead of `gemini-4-argon` on `radius`, and drops entries removed from the Pi 1.10.0 catalog (`grok-4.6` on `github-copilot`, `minimax-m2.5` on Qwen Token Plan). The new `google-ai-ultra` provider is intentionally left unranked.

## [0.1.23] - 2026-12-03

- Pi 1.8.0 development compatibility (automated checks only; no fleet certification). Model preference ladder drops stale patterns that no longer match the catalog, ranks `glm-5.4` directly above `glm-5.3` on `baseten` and `opencode-go`, and uses `zai-glm-5-4` instead of `zai-glm-5-2` on `mistral`.

## [0.1.22] - 2026-11-27

- Model preference ladder is refreshed for the Pi 1.7.0 catalog: entries removed from the catalog are dropped, `ant-ling` is restored (Ling 3.1 Flash > 3.2 Flash > 3.0 Flash; previously no match on Pi 1.7.0), `glm-5.4` ranks above `glm-5.3` on `zai` and `zai-coding-cn`, Qwen4 Max ranks above the previous top Qwen Max on Qwen Token Plan, `opencode-go`, and `together`, and `together` ranks GLM-5.3 above GLM-5.3-Flash.

## [0.1.21] - 2026-11-22

- Model preference ladder ranks GPT-6.2 Astra and Sol above GPT-6 Astra and GPT-6.1 Sol, drops stale catalog entries, and adds `glm-5.3` and `deepseek-v4.1-flash` (below `deepseek-v4-pro`) on Qwen Token Plan.

## [0.1.20] - 2026-11-17

- Refreshed the model preference catalog for Pi 1.5.2: Fable 5.2 ranks above Fable 5.1 where available, Kimi K3.1 Pro ranks above K3 on more providers, GPT-6.1 Terra and Gemini 4 Argon join the Radius ladder, qwen-token-plan-individual-cn is supported, and models Pi dropped are removed.
- First release to ship a package changelog, so Pi 1.5.0+ shows release notes after an update.
