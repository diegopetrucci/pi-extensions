// Generated copy of shared/git-references/git-references.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Callers retain cwd, timeout and failure policy. Detached HEAD has no branch. */
export async function currentBranchName(
  readGit: (args: string[]) => Promise<string>,
): Promise<string | null> {
  const output = await readGit(["branch", "--show-current"]);
  return output.trim() || null;
}

export function pullRequestNumber(raw: string): number | undefined {
  if (!/^\d+$/.test(raw)) return undefined;
  const number = Number(raw);
  return Number.isSafeInteger(number) && number > 0 ? number : undefined;
}
