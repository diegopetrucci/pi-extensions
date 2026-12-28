// Generated copy of shared/subagent-thinking/preference-completions.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
export function preferenceCompletions(thinkingLevels: readonly string[]) {
  return (prefix: string) => {
    // Pi replaces the entire argument prefix, including the action and trailing space.
    const [action, query, extra] = prefix.trimStart().toLowerCase().split(/\s+/);
    if (extra !== undefined) return null;
    let values: readonly string[];
    if (query === undefined) values = ["status", "model", "thinking", "clear"];
    else if (action === "thinking") values = thinkingLevels;
    else if (action === "clear") values = ["all", "model", "thinking"];
    else if (action === "model") values = ["auto"];
    else return null;

    const matches = values.filter((value) => value.startsWith(query ?? action));
    return matches.length > 0
      ? matches.map((label) => ({
          label,
          value: query === undefined ? label : `${action} ${label}`,
        }))
      : null;
  };
}
