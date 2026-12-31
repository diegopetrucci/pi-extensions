import ts from "typescript";

const DIRECT_HELPERS = new Set(["execFile", "execFileAsync", "spawnSync"]);

function initializerAliasName(node, aliases) {
  if (ts.isIdentifier(node) && aliases.has(node.text)) return node.text;
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === "promisify" &&
    node.arguments.length === 1 &&
    ts.isIdentifier(node.arguments[0]) &&
    node.arguments[0].text === "execFile"
  ) {
    return "execFile";
  }
  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken
  ) {
    return initializerAliasName(node.left, aliases) ?? initializerAliasName(node.right, aliases);
  }
  return null;
}

function collectHelperAliases(sourceFile) {
  const aliases = new Set(DIRECT_HELPERS);
  let added = true;

  while (added) {
    added = false;
    const visit = (node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        if (!aliases.has(node.name.text) && initializerAliasName(node.initializer, aliases)) {
          aliases.add(node.name.text);
          added = true;
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }

  return aliases;
}

function isPiExecCall(node) {
  return (
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "exec" &&
    ts.isIdentifier(node.expression.expression) &&
    node.expression.expression.text === "pi"
  );
}

function calleeName(node) {
  if (ts.isIdentifier(node.expression)) return node.expression.text;
  return null;
}

function propertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

function isDisabledTimeout(value) {
  if (ts.isParenthesizedExpression(value)) return isDisabledTimeout(value.expression);
  if (ts.isNumericLiteral(value)) return Number(value.text) <= 0;
  if (ts.isPrefixUnaryExpression(value) && ts.isNumericLiteral(value.operand))
    return value.operator === ts.SyntaxKind.MinusToken || Number(value.operand.text) === 0;
  return (
    value.kind === ts.SyntaxKind.NullKeyword ||
    (ts.isIdentifier(value) && value.text === "undefined")
  );
}

function optionsHaveTimeout(node) {
  if (!node) return false;
  if (ts.isParenthesizedExpression(node)) return optionsHaveTimeout(node.expression);
  if (ts.isConditionalExpression(node)) {
    return optionsHaveTimeout(node.whenTrue) && optionsHaveTimeout(node.whenFalse);
  }
  if (!ts.isObjectLiteralExpression(node)) return false;

  return node.properties.some((property) => {
    if (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) {
      return (
        propertyNameText(property.name) === "timeout" &&
        (ts.isShorthandPropertyAssignment(property) || !isDisabledTimeout(property.initializer))
      );
    }
    return false;
  });
}

export function findHelperCommandsMissingTimeout(filePath, sourceText) {
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.ES2022, true);
  const aliases = collectHelperAliases(sourceFile);
  const missing = [];

  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const name = calleeName(node);
      const isHelper = isPiExecCall(node) || (name !== null && aliases.has(name));
      if (isHelper && !optionsHaveTimeout(node.arguments[2])) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        missing.push({
          filePath,
          line: line + 1,
          call: node.getText(sourceFile).replace(/\s+/g, " ").slice(0, 160),
        });
      }
    }
    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return missing;
}
