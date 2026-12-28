// Generated copy of shared/subagent-runtime/isolated-session.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import {
  DefaultResourceLoader,
  SettingsManager,
  SessionManager,
  getAgentDir,
} from "@earendil-works/pi-coding-agent";
import { getModelRuntimeOption, isolatedLoaderOptions } from "./subagent-runtime.ts";

type LoaderOptions = NonNullable<ConstructorParameters<typeof DefaultResourceLoader>[0]>;

// Reload once for a run, and give every fallback model a fresh transcript.
export function isolatedSession(
  ctx: Parameters<typeof getModelRuntimeOption>[0],
  cwd: string,
  projectTrusted: boolean,
  role: Pick<LoaderOptions, "extensionFactories" | "systemPromptOverride">,
) {
  // Only warm during a run, while usage is being collected.
  const settingsManager = SettingsManager.inMemory(
    { cacheWarming: "streaming" },
    { projectTrusted },
  );
  const resourceLoader = new DefaultResourceLoader({
    ...isolatedLoaderOptions(cwd, getAgentDir(), settingsManager),
    ...role,
    appendSystemPromptOverride: () => [],
    skillsOverride: () => ({ skills: [], diagnostics: [] }),
    promptsOverride: () => ({ prompts: [], diagnostics: [] }),
    themesOverride: () => ({ themes: [], diagnostics: [] }),
    agentsFilesOverride: () => ({ agentsFiles: [] }),
  });
  return {
    resourceLoader,
    sessionOptions: () => ({
      cwd,
      ...getModelRuntimeOption(ctx),
      resourceLoader,
      settingsManager,
      sessionManager: SessionManager.inMemory(cwd),
    }),
  };
}
