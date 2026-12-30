import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";

async function checkDirtyRepo(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  action: string,
): Promise<{ cancel: boolean } | undefined> {
  // Repo hooks would run here regardless of project trust: core.fsmonitor=false disables the
  // fsmonitor hook, and --no-optional-locks skips the index write that fires post-index-change.
  const { stdout, code, killed } = await pi.exec(
    "git",
    ["--no-optional-locks", "-c", "core.fsmonitor=false", "status", "--porcelain"],
    { timeout: 15_000, signal: ctx.signal },
  );

  if (killed || code !== 0) {
    return;
  }

  const hasChanges = stdout.trim().length > 0;
  if (!hasChanges) {
    return;
  }

  if (!ctx.hasUI) {
    return { cancel: true };
  }

  const statusEntries = stdout.trim().split("\n").filter(Boolean).length;
  const label = statusEntries === 1 ? "Git status entry" : "Git status entries";

  const choice = await ctx.ui.select(
    `You have uncommitted changes (${statusEntries} ${label}). ${action} anyway?`,
    ["Yes, proceed anyway", "No, let me commit first"],
    { blockedKind: "permission" },
  );

  if (choice !== "Yes, proceed anyway") {
    ctx.ui.notify("Commit your changes first", "warning");
    return { cancel: true };
  }
}

export default function (pi: ExtensionAPI) {
  pi.on("session_before_switch", async (event, ctx) => {
    const action = event.reason === "new" ? "Start a new session" : "Switch sessions";
    return checkDirtyRepo(pi, ctx, action);
  });

  pi.on("session_before_fork", async (_event, ctx) => {
    return checkDirtyRepo(pi, ctx, "Fork");
  });
}
