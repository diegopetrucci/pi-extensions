// Generated copy of shared/config-layers/config-layers.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONFIG_DIR_NAME, getAgentDir } from "@earendil-works/pi-coding-agent";
import { isTrustedProject, type ProjectConfigContext } from "./project-trust.ts";

type ProjectScope = "cwd" | "ancestors";

function projectPath(cwd: string, file: string, scope: ProjectScope) {
  const local = join(cwd, CONFIG_DIR_NAME, file);
  if (scope === "cwd") return local;
  let current = cwd;
  while (true) {
    const path = join(current, CONFIG_DIR_NAME, file);
    if (existsSync(path)) return path;
    const parent = dirname(current);
    if (parent === current) return local;
    current = parent;
  }
}

export function loadConfigLayers<Config, Overrides>(
  ctx: ProjectConfigContext,
  file: string,
  scope: ProjectScope,
  defaults: Config,
  read: (path: string) => Overrides,
  merge: (base: Config, overrides: Overrides) => Config,
): Config {
  const global = merge(defaults, read(join(getAgentDir(), "extensions", file)));
  if (!isTrustedProject(ctx)) return global;
  return merge(global, read(projectPath(ctx.cwd, file, scope)));
}
