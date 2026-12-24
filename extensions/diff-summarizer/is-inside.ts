// Generated copy of shared/is-inside/is-inside.ts.
// Edit the canonical source, then run `npm run sync:shared`.
// Do not edit this package-local copy directly.
/**
 * Lexical path containment shared by checkout and workspace guards.
 *
 * Both sides are resolved first. A child is inside the parent when it is the
 * parent itself or a descendant whose next character is a path separator, so
 * `/tmp/foo` does not contain `/tmp/foobar`.
 */
import * as path from "node:path";

export function isInside(parent: string, child: string): boolean {
  const parentResolved = path.resolve(parent);
  const childResolved = path.resolve(child);
  return (
    childResolved === parentResolved || childResolved.startsWith(`${parentResolved}${path.sep}`)
  );
}
