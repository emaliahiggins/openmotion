import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import ts from "typescript-5";

const roots = ["packages/motion/src/App.ts", "studio/src/motion/ExploreStudios.tsx"];
const allowlistPath = ".harness/ssr-browser-globals.json";
const browserGlobals = new Set([
  "window",
  "document",
  "navigator",
  "location",
  "history",
  "localStorage",
  "sessionStorage",
  "matchMedia",
  "requestAnimationFrame",
  "MutationObserver",
  "ResizeObserver",
  "IntersectionObserver",
  "customElements",
  "HTMLElement",
  "HTMLCanvasElement",
]);

function runtimeSpecifier(statement) {
  if (ts.isImportDeclaration(statement)) {
    const clause = statement.importClause;
    if (clause?.isTypeOnly) return;
    if (!clause?.name && clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
      const { elements } = clause.namedBindings;
      if (elements.length && elements.every((binding) => binding.isTypeOnly)) return;
    }
    return statement.moduleSpecifier.text;
  }
  if (ts.isExportDeclaration(statement) && !statement.isTypeOnly) {
    if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      const { elements } = statement.exportClause;
      if (elements.length && elements.every((binding) => binding.isTypeOnly)) return;
    }
    return statement.moduleSpecifier?.text;
  }
}

function readGraph(root, entries) {
  const config = ts.getParsedCommandLineOfConfigFile(
    resolve(root, "studio/tsconfig.json"),
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic(error) {
        throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
      },
    },
  );
  const cache = ts.createModuleResolutionCache(root, (name) => name, config.options);
  const sources = new Map();
  const pending = new Set(entries.map((entry) => resolve(root, entry)));
  for (const file of pending) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    sources.set(file, source);
    for (const statement of source.statements) {
      const specifier = runtimeSpecifier(statement);
      if (!specifier) continue;
      const target = ts.resolveModuleName(specifier, file, config.options, ts.sys, cache)
        .resolvedModule?.resolvedFileName;
      if (
        target?.startsWith(root + sep) &&
        !target.includes(`${sep}node_modules${sep}`) &&
        /\.(?:[cm]?[jt]s|[jt]sx)$/.test(target) &&
        !/\.d\.[cm]?ts$/.test(target)
      ) {
        pending.add(target);
      }
    }
  }
  return sources;
}

function browserGlobal(node, checker) {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    const receiver = ts.skipOuterExpressions(node.expression);
    const key = ts.isPropertyAccessExpression(node) ? node.name : node.argumentExpression;
    if (
      ts.isIdentifier(receiver) &&
      (receiver.text === "globalThis" || receiver.text === "self") &&
      !hasRuntimeBinding(checker.getSymbolAtLocation(receiver)) &&
      (ts.isPropertyAccessExpression(node) || ts.isStringLiteralLike(key)) &&
      browserGlobals.has(key.text)
    ) {
      return key.text;
    }
  }
  if (!ts.isIdentifier(node) || !browserGlobals.has(node.text)) return;

  const parent = node.parent;
  const shorthand = ts.isShorthandPropertyAssignment(parent) && parent.name === node;
  if (!shorthand && !ts.isExportAssignment(parent) && !ts.isInExpressionContext(node)) return;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return;
  const symbol = shorthand
    ? checker.getShorthandAssignmentValueSymbol(parent)
    : checker.getSymbolAtLocation(node);
  if (!hasRuntimeBinding(symbol)) return node.text;
}

function hasRuntimeBinding(symbol) {
  return symbol?.declarations?.some(
    (declaration) =>
      !(ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Ambient) &&
      !ts.isTypeAliasDeclaration(declaration) &&
      !ts.isInterfaceDeclaration(declaration),
  );
}

function isSafeTypeof(node) {
  if (!ts.isIdentifier(node)) return false;
  let expression = node;
  while (ts.isOuterExpression(expression.parent) && expression.parent.expression === expression) {
    expression = expression.parent;
  }
  return ts.isTypeOfExpression(expression.parent);
}

export function findBrowserGlobals(root, entries, allowlist = []) {
  const sources = readGraph(root, entries);
  const options = { allowJs: true, noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options, true);
  host.getSourceFile = (file) => sources.get(file);
  const checker = ts.createProgram([...sources.keys()], options, host).getTypeChecker();
  const exceptions = new Set(allowlist);
  const violations = [];

  for (const [file, source] of sources) {
    const path = relative(root, file).split(sep).join("/");
    visit(source);

    function visit(node) {
      if (
        ts.isHeritageClause(node) &&
        node.token === ts.SyntaxKind.ExtendsKeyword &&
        ts.isClassLike(node.parent)
      ) {
        for (const base of node.types) visit(base.expression);
        return;
      }
      if (
        ts.isTypeNode(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node) ||
        ts.isImportDeclaration(node) ||
        ts.isExportDeclaration(node)
      )
        return;
      if (ts.isFunctionLike(node)) {
        if (node.name && ts.isComputedPropertyName(node.name)) visit(node.name);
        ts.getDecorators(node)?.forEach(visit);
        return;
      }
      if (ts.isPropertyDeclaration(node) && !ts.hasStaticModifier(node)) {
        if (ts.isComputedPropertyName(node.name)) visit(node.name);
        ts.getDecorators(node)?.forEach(visit);
        return;
      }
      const name = browserGlobal(node, checker);
      if (name && !isSafeTypeof(node)) {
        const declaration = ts.findAncestor(node, ts.isVariableDeclaration);
        const exception = [...exceptions].find(
          (entry) =>
            entry.file === path && entry.initializer === declaration?.initializer?.getText(source),
        );
        if (exception) {
          exceptions.delete(exception);
        } else {
          const position = source.getLineAndCharacterOfPosition(node.getStart(source));
          violations.push(
            `${path}:${position.line + 1}:${position.character + 1}: module-scope access to ${name}. Move the access into a function, use typeof to probe availability, or load the browser-only module with a dynamic import.`,
          );
        }
      }
      ts.forEachChild(node, visit);
    }
  }

  for (const entry of exceptions) {
    violations.push(`${allowlistPath}: remove the unused exception for ${entry.file}.`);
  }
  return violations;
}

function allowlistGrowth(root, base, allowlist) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  if (!base || !git("ls-tree", "--name-only", base, "--", allowlistPath).trim()) return [];
  const previous = JSON.parse(git("show", `${base}:${allowlistPath}`));
  const violations = [];
  for (const entry of allowlist) {
    const index = previous.findIndex(
      (prior) => prior.file === entry.file && prior.initializer === entry.initializer,
    );
    if (index === -1) {
      violations.push(
        `${allowlistPath}: remove the added exception for ${entry.file}. Any expansion requires an explicit policy change and code owner review.`,
      );
    } else {
      previous.splice(index, 1);
    }
  }
  return violations;
}

if (import.meta.main) {
  const root = resolve(import.meta.dirname, "../..");
  const allowlist = JSON.parse(readFileSync(resolve(root, allowlistPath), "utf8"));
  for (const entry of allowlist) {
    if (!entry.reason?.trim())
      throw new Error(`${allowlistPath}: explain the exception for ${entry.file}.`);
  }
  const violations = [
    ...allowlistGrowth(root, process.argv[2], allowlist),
    ...findBrowserGlobals(root, roots, allowlist),
  ];
  if (violations.length) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
  }
}
