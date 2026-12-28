// Generated copy of shared/subagent-cli/string-enum.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
import { Type, type TUnsafe } from "typebox";

// pi-ai 1.5 StringEnum no longer returns a TypeBox schema, which breaks Static inference.
export function StringEnum<const T extends readonly string[]>(
  values: T,
  options: { description?: string; default?: T[number] } = {},
): TUnsafe<T[number]> {
  return Type.Unsafe<T[number]>({
    type: "string",
    enum: [...values],
    ...(options.description !== undefined && { description: options.description }),
    ...(options.default !== undefined && { default: options.default }),
  });
}
