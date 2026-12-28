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

export function isFilesystemRoot(resolvedPath: string): boolean {
  // Node parses the namespace prefix of an extended UNC path as its root.
  const volumePath = resolvedPath.replace(/^\\\\[?.]\\UNC\\/i, "\\\\");
  return path.parse(volumePath).root === volumePath;
}

export function isInside(parent: string, child: string): boolean {
  const parentResolved = path.resolve(parent);
  const childResolved = path.resolve(child);
  const prefix = parentResolved.endsWith(path.sep) ? parentResolved : parentResolved + path.sep;
  return childResolved === parentResolved || childResolved.startsWith(prefix);
}
