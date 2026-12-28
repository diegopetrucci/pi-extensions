// Generated copy of shared/session-projection/session-projection.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
// Validate only the cross-package projection envelope. Each consumer
// interprets message content according to its own host types.
type ProjectedMessage = { role: string };
type SourceEntry = { id: string; type: string };
export type ProjectedEntry<Entry = SourceEntry, Message = ProjectedMessage> = {
  sourceEntry: Entry;
  messages: Message[];
};
export type SessionProjection<Entry = SourceEntry, Message = ProjectedMessage> = {
  entries: ProjectedEntry<Entry, Message>[];
  messages: Message[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isProjectedMessage(value: unknown): value is ProjectedMessage {
  return isRecord(value) && typeof value.role === "string" && value.role.length > 0;
}

function isProjectionSourceEntry(value: unknown): value is SourceEntry {
  return (
    isRecord(value) &&
    typeof value.type === "string" &&
    value.type.length > 0 &&
    typeof value.id === "string" &&
    value.id.length > 0
  );
}

export function normalizeSessionProjection(value: unknown): SessionProjection | undefined {
  if (!isRecord(value) || !Array.isArray(value.entries)) return undefined;

  const entries: ProjectedEntry[] = [];
  for (const candidate of value.entries) {
    if (
      !isRecord(candidate) ||
      !isProjectionSourceEntry(candidate.sourceEntry) ||
      !Array.isArray(candidate.messages)
    )
      return undefined;
    if (!candidate.messages.every(isProjectedMessage)) return undefined;
    entries.push({
      sourceEntry: candidate.sourceEntry,
      messages: candidate.messages,
    });
  }

  // Entries carry the provenance that Pi uses to apply omissions and
  // replacements. Validate the optional flattened field for compatibility, but
  // derive the messages used by callers from entries so stale/invented records
  // cannot bypass canonical context edits.
  if (
    "messages" in value &&
    (!Array.isArray(value.messages) || !value.messages.every(isProjectedMessage))
  )
    return undefined;
  return { entries, messages: entries.flatMap((entry) => entry.messages) };
}
