import assert from "node:assert/strict";
import test from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve, relative, sep } from "node:path";
import ts from "typescript";

test("领域算法只引用域内模块，运行时身份、时钟和随机数从边界传入", () => {
  const root = resolve("src/domain");
  const violations = [];
  for (const entry of readdirSync(root, { recursive: true })) {
    if (!/\.[cm]?[jt]sx?$/.test(entry)) continue;
    const file = join(root, entry);
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    const report = (node) =>
      violations.push(
        entry +
          ":" +
          (source.getLineAndCharacterOfPosition(node.getStart()).line + 1) +
          " " +
          node.getText(source),
      );
    function visit(node) {
      const spec =
        ts.isImportDeclaration(node) || ts.isExportDeclaration(node)
          ? node.moduleSpecifier
          : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
            ? node.argument.literal
            : undefined;
      if (spec && ts.isStringLiteral(spec)) {
        const dir = resolve(file, "..");
        if (
          !spec.text.startsWith(".") ||
          relative(root, resolve(dir, spec.text)).startsWith(".." + sep)
        )
          report(spec);
      }
      if (
        ts.isCallExpression(node) &&
        /^(require$|import$|Date\.now$|Math\.random$|fetch$|crypto\.|globalThis\.|process\.|window\.|document\.)/.test(
          node.expression.getText(source),
        )
      )
        report(node.expression);
      if (
        ts.isNewExpression(node) &&
        node.expression.getText(source) === "Date" &&
        !node.arguments?.length
      )
        report(node);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
  assert.deepEqual(violations, []);
});
