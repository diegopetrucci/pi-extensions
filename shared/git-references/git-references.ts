/** Callers retain cwd, timeout and failure policy. Detached HEAD has no branch. */
export async function currentBranchName(
  readGit: (args: string[]) => Promise<string>,
): Promise<string | null> {
  const output = await readGit(["branch", "--show-current"]);
  return output.trim() || null;
}
