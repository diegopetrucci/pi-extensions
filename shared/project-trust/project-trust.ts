export type ProjectConfigContext = { cwd: string; isProjectTrusted?: () => boolean };
/** A missing host trust API must never opt a project in. */
export function isTrustedProject(ctx: ProjectConfigContext): boolean {
  return typeof ctx.isProjectTrusted === "function" && ctx.isProjectTrusted();
}
