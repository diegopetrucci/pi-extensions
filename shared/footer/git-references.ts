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
