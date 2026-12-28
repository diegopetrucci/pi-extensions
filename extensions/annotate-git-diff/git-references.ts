// Generated copy of shared/footer/git-references.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Callers retain cwd, timeout and failure policy. Detached HEAD has no branch. */
export async function currentBranchName(
  readGit: (args: string[]) => Promise<string>,
): Promise<string | null> {
  const output = await readGit(["branch", "--show-current"]);
  return output.trim() || null;
}

export function pullRequestNumber(raw: unknown): number | undefined {
  if (typeof raw !== "number" && (typeof raw !== "string" || !/^\d+$/.test(raw.trim())))
    return undefined;
  const number = Number(raw);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}

/** Read the remote tracking ref. Callers choose their own base fallback. */
export async function originHead(readGit: (args: string[]) => Promise<string>) {
  const ref = (await readGit(["symbolic-ref", "refs/remotes/origin/HEAD", "--short"])).trim();
  return ref ? { ref, branch: ref.replace(/^origin\//, "") } : undefined;
}
