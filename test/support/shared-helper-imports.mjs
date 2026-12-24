import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

import { REPO_ROOT } from "../../scripts/sync-shared.mjs";

export function inspectSharedHelper(text, helper, modulePath) {
  const file = ts.createSourceFile("index.ts", text, ts.ScriptTarget.Latest);
  const imported = file.statements.some((statement) => {
    if (!ts.isImportDeclaration(statement) || statement.moduleSpecifier.text !== modulePath) {
      return false;
    }
    const clause = statement.importClause;
    const bindings = clause?.namedBindings;
    return (
      bindings &&
      ts.isNamedImports(bindings) &&
      !clause.isTypeOnly &&
      bindings.elements.some(
        (item) =>
          !item.isTypeOnly &&
          item.name.text === helper &&
          (item.propertyName ?? item.name).text === helper,
      )
    );
  });

  function redefinesHelper(node) {
    if (
      (ts.isFunctionDeclaration(node) ||
        ts.isFunctionExpression(node) ||
        ts.isVariableDeclaration(node) ||
        ts.isBindingElement(node)) &&
      node.name?.text === helper
    ) {
      return true;
    }
    return ts.forEachChild(node, redefinesHelper);
  }

  return { imported, redefined: Boolean(redefinesHelper(file)) };
}

export function assertSharedHelperImports(consumers, helper) {
  const required = new Map(
    consumers.map(({ destination }) => [
      path.join(path.dirname(destination), "index.ts"),
      `./${path.basename(destination)}`,
    ]),
  );
  const entries = globSync("extensions/*/index.ts", { cwd: REPO_ROOT });
  const offenders = [];
  for (const file of new Set([...required.keys(), ...entries])) {
    const text = readFileSync(path.join(REPO_ROOT, file), "utf8");
    const modulePath = required.get(file);
    const { imported, redefined } = inspectSharedHelper(text, helper, modulePath);
    if (modulePath && !imported) {
      offenders.push(`${file} does not import ${helper} from ${modulePath}`);
    }
    if (redefined) offenders.push(`${file} redefines ${helper}`);
  }
  assert.deepEqual(offenders, [], offenders.join("\n"));
}
