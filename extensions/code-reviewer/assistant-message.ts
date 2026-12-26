// Generated copy of shared/assistant-message/assistant-message.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/** Select before checking for text or completion so an unusable reply never reveals an older answer. */
export function latestAssistant<T>(
  items: readonly T[],
  messageOf: (item: T) => unknown,
): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if ((messageOf(item) as { role?: unknown } | null)?.role === "assistant") return item;
  }
  return undefined;
}

export function joinAssistantText(
  content: unknown,
  separator: string,
  format: "blocks" | "loose" = "blocks",
): string {
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (format === "loose" && typeof part === "string") {
      parts.push(part);
      continue;
    }
    if (
      (part?.type === "text" || (format === "loose" && part?.type === undefined)) &&
      typeof part?.text === "string"
    )
      parts.push(part.text);
  }
  return parts.join(separator);
}
