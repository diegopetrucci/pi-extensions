// Generated copy of shared/project-trust/project-trust.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

export type ProjectConfigContext = Pick<ExtensionContext, "cwd"> &
  Partial<Pick<ExtensionContext, "isProjectTrusted">>;

/** A missing host trust API must never opt a project in. */
export function isTrustedProject(ctx: ProjectConfigContext): boolean {
  return typeof ctx.isProjectTrusted === "function" && ctx.isProjectTrusted();
}
