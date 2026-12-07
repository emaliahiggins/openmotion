import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import ts from "typescript-5";

const roots = ["packages/motion/src/App.ts", "studio/src/motion/ExploreStudios.tsx"];
const allowlistPath = ".harness/ssr-browser-globals.json";
const browserGlobals = new Set([
  "window",
  "self",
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
  const pending = new Set(entries.map((entry) => resolve(root, entry)));
  for (const file of pending) {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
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
  return [...pending];
}

function isExpressionWrapper(node) {
  return (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node) ||
    ts.isSatisfiesExpression(node)
  );
}

function unwrap(node) {
  while (node && isExpressionWrapper(node)) node = node.expression;
  return node;
}

function isGlobalThis(node, checker) {
  const identifier = unwrap(node);
  return (
    identifier &&
    ts.isIdentifier(identifier) &&
    identifier.text === "globalThis" &&
    !hasRuntimeBinding(checker.getSymbolAtLocation(identifier))
  );
}

function propertyKey(node) {
  const key = ts.isComputedPropertyName(node) ? unwrap(node.expression) : node;
  if (ts.isStringLiteralLike(key) || (key === node && ts.isIdentifier(key))) return key.text;
}

function browserGlobal(node, checker) {
  if (ts.isPropertyAccessExpression(node) || ts.isElementAccessExpression(node)) {
    if (!isGlobalThis(node.expression, checker)) return;
    const key = ts.isPropertyAccessExpression(node)
      ? node.name.text
      : unwrap(node.argumentExpression);
    const name = typeof key === "string" ? key : ts.isStringLiteralLike(key) ? key.text : undefined;
    if (browserGlobals.has(name)) return name;
  }
  if (ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent)) {
    const declaration = node.parent.parent;
    if (ts.isVariableDeclaration(declaration) && isGlobalThis(declaration.initializer, checker)) {
      const name = propertyKey(node.propertyName ?? node.name);
      if (browserGlobals.has(name)) return name;
    }
  }
  if (!ts.isIdentifier(node) || !browserGlobals.has(node.text)) return;

  const parent = node.parent;
  const shorthand = ts.isShorthandPropertyAssignment(parent) && parent.name === node;
  let symbol;
  if (shorthand) {
    symbol = checker.getShorthandAssignmentValueSymbol(parent);
  } else if (ts.isExportSpecifier(parent)) {
    const declaration = parent.parent.parent;
    if (
      parent.isTypeOnly ||
      declaration.isTypeOnly ||
      declaration.moduleSpecifier ||
      node !== (parent.propertyName ?? parent.name)
    )
      return;
    symbol = checker.getExportSpecifierLocalTargetSymbol(parent);
  } else {
    if (
      parent.name === node ||
      parent.propertyName === node ||
      parent.label === node ||
      (parent.tagName === node && /^[a-z]/.test(node.text))
    )
      return;
    symbol = checker.getSymbolAtLocation(node);
  }
  if (!hasRuntimeBinding(symbol)) return node.text;
}

function hasRuntimeBinding(symbol) {
  return symbol?.declarations?.some(
    (declaration) =>
      !(ts.getCombinedModifierFlags(declaration) & ts.ModifierFlags.Ambient) &&
      !ts.isTypeAliasDeclaration(declaration) &&
      !ts.isInterfaceDeclaration(declaration) &&
      !declaration.isTypeOnly &&
      !ts.findAncestor(declaration, ts.isImportClause)?.isTypeOnly,
  );
}

function isSafeTypeof(node) {
  let expression = node;
  while (isExpressionWrapper(expression.parent) && expression.parent.expression === expression) {
    expression = expression.parent;
  }
  return ts.isTypeOfExpression(expression.parent);
}

export function findBrowserGlobals(root, entries, allowlist = []) {
  validateAllowlist(allowlist);
  const program = ts.createProgram(readGraph(root, entries), {
    allowJs: true,
    noLib: true,
    noResolve: true,
    types: [],
    moduleDetection: ts.ModuleDetectionKind.Force,
  });
  const checker = program.getTypeChecker();
  const exceptions = new Set(
    allowlist.map((entry) => ({
      file: entry.file,
      initializer: initializerTokens(entry.initializer),
    })),
  );
  const violations = [];

  for (const source of program.getSourceFiles()) {
    const path = relative(root, source.fileName).split(sep).join("/");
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
        ts.isImportEqualsDeclaration(node) ||
        ts.isJsxClosingElement(node) ||
        (ts.canHaveModifiers(node) &&
          ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.DeclareKeyword))
      )
        return;
      if (ts.isFunctionLike(node)) {
        if (node.name && ts.isComputedPropertyName(node.name)) visit(node.name);
        ts.getDecorators(node)?.forEach(visit);
        for (const parameter of node.parameters) ts.getDecorators(parameter)?.forEach(visit);
        return;
      }
      if (
        ts.isPropertyDeclaration(node) &&
        !ts.getModifiers(node)?.some((modifier) => modifier.kind === ts.SyntaxKind.StaticKeyword)
      ) {
        if (ts.isComputedPropertyName(node.name)) visit(node.name);
        ts.getDecorators(node)?.forEach(visit);
        return;
      }
      const name = browserGlobal(node, checker);
      if (name && !isSafeTypeof(node)) {
        const declaration = ts.findAncestor(node, ts.isVariableDeclaration);
        const initializer = declaration?.initializer;
        const exception =
          initializer &&
          [...exceptions].find(
            (entry) =>
              entry.file === path &&
              entry.initializer === initializerTokens(initializer.getText(source)),
          );
        if (exception) {
          exceptions.delete(exception);
        } else {
          const position = source.getLineAndCharacterOfPosition(node.getStart(source));
          violations.push(
            `${path}:${position.line + 1}:${position.character + 1}: module-scope access to ${name}. Move the read into a function or dynamically import the browser-only module. Use typeof on the global itself when only testing availability.`,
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

function validateAllowlist(allowlist) {
  if (
    !Array.isArray(allowlist) ||
    !allowlist.every(
      (entry) =>
        entry &&
        [entry.file, entry.initializer, entry.reason].every(
          (value) => typeof value === "string" && value.trim(),
        ),
    )
  ) {
    throw new Error(`${allowlistPath}: each exception needs a file, an initializer, and a reason.`);
  }
}

function initializerTokens(initializer) {
  const scanner = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    initializer,
  );
  const tokens = [];
  while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) tokens.push(scanner.getTokenText());
  return JSON.stringify(tokens);
}

export function allowlistGrowth(root, base, allowlist) {
  if (!base?.trim()) throw new Error("Pass a base Git ref to check SSR allowlist growth.");
  validateAllowlist(allowlist);
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
  if (!git("ls-tree", "--name-only", base, "--", allowlistPath).trim()) return [];
  const previous = JSON.parse(git("show", `${base}:${allowlistPath}`));
  validateAllowlist(previous);
  const violations = [];
  for (const entry of allowlist) {
    const index = previous.findIndex(
      (prior) =>
        prior.file === entry.file &&
        initializerTokens(prior.initializer) === initializerTokens(entry.initializer),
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
  const violations = [
    ...allowlistGrowth(root, process.argv[2], allowlist),
    ...findBrowserGlobals(root, roots, allowlist),
  ];
  if (violations.length) {
    console.error(violations.join("\n"));
    process.exitCode = 1;
  }
}
