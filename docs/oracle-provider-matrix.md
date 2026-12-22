# Oracle provider matrix

Expected top-ranked oracle targets from the current hardcoded provider preferences in `extensions/oracle/index.ts`.

> These are the **intended first matches** when those models are available on the authenticated provider. If a preferred model is unavailable, the oracle falls back to the next preferred match, then to the heuristic ranker.
> Preference ladders are curated frontier choices, not exhaustive copies of each provider's catalog.

| Provider | Intended top pick | Notes |
|---|---|---|
| `amazon-bedrock` | `global.anthropic.claude-opus-5-5` | Prefers the stable global Bedrock alias, then the pinned canonical/regional Opus 5.5 IDs before generic availability fallback; older Opus, Fable 5.2/5.1/Fable 5, GPT-6.3/6.2/6 Astra, GPT-6.2/6.1 Sol regional/global IDs, GPT-6.1 Terra regional/global IDs, GPT-5.6 tiers, Claude Sonnet 5.5/5/4.x, Kimi K3.1 (global/us), and Grok 4.6 remain below it. |
| `ant-ling` | `Ling-3.1-flash` | Then Ling 3.2 Flash and Ling 3.0 Flash (exact IDs; Ling 3.0 Tiny and Flash VL excluded). Ling 3.1 Flash leads as Pi 1.7.0's new ant-ling default; Ling 3.2 Flash is second because it is newer but its catalog price is unknown (0/0); Ling 3.0 Flash is last. |
| `anthropic` | `claude-opus-5-6` | Then Claude Opus 5.5, Claude Opus 5, Fable 5.2, Fable 5.1, Fable 5, older Opus IDs, and Claude Sonnet 5.6/5.5/5/4.6. Claude Sonnet 4.5 was removed in Pi 1.8.0. |
| `azure` | `gpt-6.3-astra` | Then GPT-6.2 Astra, GPT-6 Astra, GPT-6.2 Sol, GPT-6.1 Sol, GPT-6 Sol, GPT-5.6 Sol, exact GPT-6.1 Terra, GPT-5.6 Terra, GPT-6 Luna, GPT-5.6 Luna, current GPT-5 aliases and newer GPT-5.x releases. Legacy alias `azure-openai-responses` (Pi 1.0.0–1.0.2) carries identical patterns. |
| `baseten` | `moonshotai/Kimi-K3.1-Pro` | Then Kimi K3, GLM 5.4/5.3, DeepSeek V4 Pro variants, and GLM 5.2. Nemotron Ultra, GPT OSS 120B, DeepSeek V4 Flash 0731 and GLM 5.2 Fast were removed in Pi 1.8.0. |
| `cerebras` | `gpt-oss-120b` | Then Qwen3.8 27B. |
| `cloudflare-ai-gateway` | `claude-fable-5-1` | Then Claude Fable 5, current Claude Opus, GPT-6.3/6.2/6 Astra, GPT-6.2/6.1/6 Sol, GPT-6.1 Terra, GPT-6 Luna with GPT-5.6 fallbacks, GPT-5.x, and Workers AI GLM 5.3 and GPT OSS reasoning models. |
| `cloudflare-workers-ai` | `@cf/zai-org/glm-5.3` | Then GPT OSS 120B, Qwen 3.8 27B, and GLM 4.7 Flash. Retired Kimi K2.7 Code/K2.6, DeepSeek V4 Pro 0813, GLM 5.2, Nemotron 120B and Qwen3 30B patterns were removed in Pi 1.7.0. |
| `deepseek` | `deepseek-v4-pro` | Then DeepSeek V4.1 Flash. |
| `fireworks` | `accounts/fireworks/models/kimi-k3p1-pro` | Then Kimi K3, Kimi K3 Fast and MiniMax M3. Six Pi 0.99-unreachable legacy patterns were removed without activating a replacement; any future mapping is deferred policy. |
| `github-copilot` | `claude-opus-5.5` | Then Claude Opus 5, Claude Fable 5.1, Opus 4.8, GPT-6.3/6.2/6 Astra, GPT-6.2/6.1 Sol, GPT-6 Sol, GPT-5.6 Sol, exact GPT-6.1 Terra, GPT-6 Luna, GPT-5.6 Luna, GPT-5.3 Codex, Claude Sonnet 5.5/5/4.6, and Grok 4.7/4.5. Gemini 4 Argon, the bare Claude Fable 5 pattern, Grok 4.6 and Kimi K3 were removed in Pi 1.10.0. |
| `google` | `gemini-4-argon` | Then Gemini 3.1 Pro customtools/Pro, Gemini 3.8/3.7/3.6/3.5 Flash, Gemini 2.5 Pro/Flash, Gemini 3.1 Flash Lite, and Gemini 2.5 Flash Lite. |
| `google-ai-ultra` | `—` | Pi 1.10.0 built-in provider that is intentionally unranked (empty ladder, same convention as `typesafe`, but it does expose chat models); selection falls back to the generic heuristic ranker. |
| `google-vertex` | `gemini-4-argon` | Then Gemini 3.1 Pro customtools/Pro, Gemini 3.8/3.7/3.6/3.5 Flash, Gemini 3 Flash, and Gemini 3.1 Flash Lite. Gemini 2.5 Pro/Flash/Flash Lite were removed in Pi 1.8.0. |
| `groq` | `openai/gpt-oss-120b` | Then GPT OSS 20B. |
| `huggingface` | `moonshotai/Kimi-K3` | Then GLM 5.3 Flash and DeepSeek/Kimi/MiniMax/Qwen reasoning models. GLM 5.1 and Qwen3 235B Thinking were removed in Pi 1.8.0. |
| `kimi-coding` | `k3.1-pro` | Then Kimi K3.1 Pro HighSpeed, Kimi K3, and Kimi For Coding / HighSpeed. |
| `meta` | `muse-spark-1.3` | Then Muse Spark 1.2 and Muse Spark 1.1. The 1.3/1.2 Contributor tiers were removed in Pi 1.11.0. |
| `minimax` | `MiniMax-M4` | Then MiniMax M3, MiniMax M2.7 HighSpeed / regular M2.7. |
| `minimax-cn` | `MiniMax-M4` | Then MiniMax M3, MiniMax M2.7 HighSpeed / regular M2.7. |
| `mistral` | `mistral-large-4` | Mistral Large 4 ranks first. Then Mistral Medium 2604/latest, Magistral, Mistral Large latest and Small 2603, which still rank ahead of ZAI GLM 5.4 (replacing GLM 5.2 in Pi 1.8.0). |
| `moonshotai` | `kimi-k3.1-pro` | Then Kimi K3.1 Pro HighSpeed, Kimi K3, Kimi K2.7 Code/HighSpeed and K2.6. |
| `moonshotai-cn` | `kimi-k3.1-pro` | Then Kimi K3.1 Pro HighSpeed, Kimi K3, Kimi K2.7 Code/HighSpeed and K2.6. |
| `nvidia` | `nvidia/nemotron-3-ultra-550b-a55b` | Then Nemotron Nano Omni reasoning. |
| `openai` | `gpt-6.3-astra` | Then GPT-6.2 Astra, GPT-6 Astra, GPT-6.2 Sol, GPT-6.1 Sol, GPT-6 Sol, GPT-5.6 Sol, exact GPT-6.1 Terra, GPT-5.6 Terra, GPT-6 Luna, GPT-5.6 Luna, and current GPT-5 aliases. |
| `openai-codex` | `gpt-6.3-astra` | Then GPT-6.2 Astra, GPT-6 Astra, GPT-6.2 Sol, GPT-6.1 Sol, GPT-6 Sol, GPT-5.6 Sol, exact GPT-6.1 Terra, GPT-5.6 Terra, GPT-6 Luna, and GPT-5.6 Luna. |
| `opencode` | `claude-opus-5-6` | Then Claude Opus 5.5/5, Fable 5.2/5.1/5, GPT-6.3/6.2/6 Astra, GPT-6.2/6.1 Sol, GPT-6 Sol/Luna with GPT-5.6 fallbacks, GPT-5.5/5.4, older Claude Opus models, Grok 4.6/4.5, Gemini 4 Argon, Gemini 3.5, GLM 5.3, Kimi K3.1 Pro/K3, Qwen 3.8 Max/3.6, and MiniMax. |
| `opencode-go` | `gemini-4-argon` | Then GPT-6 Luna/GPT-5.6 Luna, DeepSeek V4 Pro (kept above Kimi K3.1 Pro), GLM 5.4/5.3, Qwen4 Max/Qwen 3.8 Max/3.7 Plus, MiMo 2.6 Pro, MiniMax M4/M3, Kimi K3.1 Pro/K3, and Grok 4.7 (Kimi K2.7 Code removed in Pi 1.8.0). Four Pi 0.99-unreachable legacy patterns were removed without replacement; future model policy is deferred. |
| `openrouter` | `anthropic/claude-opus-5.6` | Prefers the exact base ID before `:batch`/pro aliases; aliases remain generic fallbacks. Then Claude Opus 5.5/5, Fable 5.2/5.1/5/latest, older Claude Opus models, GPT-6.3/6.2/6 Astra, normal GPT-6.2/6.1 Sol, GPT-6 Sol/Luna with GPT-5.6 fallbacks (GPT-6.1 Terra Pro, then exact GPT-6.1 Terra, ahead of GPT-5.6 Terra), Gemini 4 Argon, Gemini Pro/Gemini 3.5, Kimi K3.1 Pro/K3/K2.7 Code/K2.6, Grok 4.7/4.6/4.5, DeepSeek, MiniMax M4/M3, and GLM 5.4/5.3/5.2/5.1. |
| `qwen-token-plan` | `qwen4-max` | Then Qwen 3.8 Max, Qwen 3.7/3.6, DeepSeek V4 Pro, GLM 5.4/5.3/5.2, Kimi K3.1 Pro/K2.7, and DeepSeek V4.1 Flash fallbacks. |
| `qwen-token-plan-cn` | `qwen4-max` | Then Qwen 3.8 Max, Qwen 3.7/3.6, DeepSeek V4 Pro, GLM 5.4/5.3/5.2, Kimi K3.1 Pro/K2.7, and DeepSeek V4.1 Flash fallbacks. |
| `qwen-token-plan-individual` | `qwen4-max` | Then Qwen 3.8 Max, Qwen 3.7 Max/Plus, Qwen 3.6 Flash, DeepSeek V4 Pro, GLM 5.3/5.2, DeepSeek V4.1 Flash, and DeepSeek V4 Flash 0731 fallbacks. |
| `qwen-token-plan-individual-cn` | `qwen4-max` | Then Qwen 3.8 Max, Qwen 3.7 Max/Plus, Qwen 3.6 Flash, DeepSeek V4 Pro, GLM 5.3/5.2, DeepSeek V4.1 Flash, and DeepSeek V4 Flash 0731 fallbacks. |
| `radius` | `gpt-6.3-astra` | Then GPT-6.2 Astra, GPT-6 Astra, Claude Opus 5.5/5, GPT-6 Sol with GPT-5.6 Sol, GPT-6.1 Terra, GPT-5.6 Terra, GPT-6 Luna with GPT-5.6 Luna, Claude Fable 5.2/5.1/5, Claude Sonnet 5.5/5, Gemini 4 Carbon, Kimi K3.1 Pro/K3, GLM 5.4/5.3, Mistral Large 4, MiniMax M3, DeepSeek V4.1 Flash, GLM 5.3 Flash, and lower-cost reasoning tiers. Two Pi 0.99-unreachable legacy strings were removed without replacement; future model policy is deferred. |
| `together` | `moonshotai/Kimi-K3.1-Pro` | Then Kimi K3, GLM 5.3, GLM 5.3 Flash/5.2, and MiniMax M3. Qwen4 Max/3.7 Max/3.6 Plus were removed in Pi 1.11.0. Four Pi 0.99/1.0.4-unreachable legacy strings were removed without replacement; future model policy is deferred. |
| `typesafe` | `—` | Pi 0.99 exposes TypeSafe here as a classifier-only provider; it has no chat model for Oracle/Contrarian preference selection. |
| `vercel-ai-gateway` | `anthropic/claude-opus-5.6` | Prefers the exact base ID before `-batch`/`-fast` aliases; aliases remain generic fallbacks. Then Claude Opus 5.5/5, Fable 5.2/5.1/5 and older Opus models, Claude Sonnet 5.6/5.5/5/4.6, GPT-6.3/6.2/6 Astra, normal GPT-6.2/6.1 Sol, GPT-6 Sol/Luna with GPT-5.6 and Codex fallbacks (exact GPT-6.1 Terra ahead of GPT-5.6 Terra), Kimi K3.1 Pro/HighSpeed then K3 and older Kimi, DeepSeek, Qwen4/3.8/3.7 Max and Plus, Gemini 4 Argon, Gemini, Grok 4.7/4.6/4.5, MiniMax M4/M3, and GLM 5.4/5.3/5.2/5.1. |
| `xai` | `grok-4.7` | Then Grok 4.6, 4.5, and 4.3. |
| `xiaomi` | `mimo-v2.6-pro-ultraspeed` | Then MiMo 2.6 Pro and MiMo 2.6 Flash. |
| `xiaomi-token-plan-ams` | `mimo-v2.6-pro` | Then MiMo 2.6 Flash. |
| `xiaomi-token-plan-cn` | `mimo-v2.6-pro` | Then MiMo 2.6 Flash. |
| `xiaomi-token-plan-sgp` | `mimo-v2.6-pro` | Then MiMo 2.6 Flash. |
| `zai` | `glm-5.4` | GLM-5.4 (1.4/4.4 catalog price) ranks directly above GLM-5.3. Then GLM-5.3. GLM-5.2, GLM-5 Turbo and GLM-4.7 were removed in Pi 1.11.0. |
| `zai-coding-cn` | `glm-5.4` | GLM-5.4 (1.4/4.4 catalog price) ranks directly above GLM-5.3. Then GLM-5.3 and GLM-5.3 Flash. GLM-5.3 HighSpeed and GLM-4.6V were removed in Pi 1.8.0. |

## Validation checklist

For manual validation on a provider:

1. authenticate that provider in pi
2. run `/oracle-model`
3. confirm the selected model matches the expected top pick above when available
4. if not, check whether the expected model is actually exposed by that subscription/auth setup
5. if the model is unavailable, verify the selected fallback is the next preferred match or a sensible heuristic result
