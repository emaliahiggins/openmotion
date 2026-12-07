import { execFileSync } from "node:child_process";
import { statSync } from "node:fs";
import path from "node:path";
import { resolveConfig } from "vite";
import {
  consume,
  gameImportBaselineFile,
  gameSourcePrefix,
  listedFiles,
  occurrences,
  relativeModulePath,
  testPattern,
} from "./policy.ts";
import { resolvedModuleSites, studioModuleResolver } from "./references.ts";

async function gameImportReferences(root: string) {
  const files = execFileSync(
    "git",
    ["ls-files", "--cached", "--others", "--exclude-standard", "--deduplicate", "-z"],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    },
  ).split("\0");
  const config = await resolveConfig(
    { configFile: path.join(root, "studio/vite.config.ts") },
    "build",
    "production",
  );
  const resolveModule = studioModuleResolver(config);
  const resolve: typeof resolveModule = async (file, reference) => {
    if (reference.kind === "glob") return resolveModule(file, reference);
    const { specifier } = reference;
    const alias = config.resolve.alias.some(({ find }) =>
      typeof find === "string"
        ? specifier === find || specifier.startsWith(find + "/")
        : find.test(specifier),
    );
    if (alias || specifier.startsWith("/")) return resolveModule(file, reference);
    if (reference.kind === "module")
      return specifier.startsWith(".") ? resolveModule(file, reference) : [];
    if (/^(?:[a-z][\w+.-]*:|#)/i.test(specifier)) return [];
    if (reference.kind === "asset") {
      const asset = path.resolve(path.dirname(file), specifier.split(/[?#]/, 1)[0]);
      return statSync(asset, { throwIfNoEntry: false })?.isFile() ? [asset] : [];
    }
    return resolveModule(file, {
      ...reference,
      specifier: specifier.startsWith(".") ? specifier : "./" + specifier,
    });
  };
  const paths = new Map<string, string>();
  const imports: { from: string; to: string; line: number }[] = [];
  const problems: string[] = [];
  for (const from of files) {
    if (!/\.(?:[cm]?[jt]sx?|css)$/.test(from)) continue;
    const file = path.join(root, from);
    if (!statSync(file, { throwIfNoEntry: false })?.isFile()) continue;
    const game = from.startsWith(gameSourcePrefix);
    const studio = from.startsWith("studio/src/") || from.startsWith("packages/motion/src/");
    for (const site of await resolvedModuleSites(file, resolve)) {
      if (site.incomplete && studio && (site.usage !== "asset" || game || !testPattern.test(from)))
        problems.push(
          `${from}:${site.line}: Use a statically resolvable import or asset path so the Game boundary can check it.`,
        );
      for (const target of site.targets) {
        const to = relativeModulePath(root, paths, target);
        const inside = to.startsWith(gameSourcePrefix);
        const reference = { from, to, line: site.line };
        if (game && !inside && to.startsWith("studio/src/")) imports.push(reference);
        if (!game && inside && to !== gameSourcePrefix + "index.ts")
          problems.push(`${from}:${site.line}: Import ${to} through ${gameSourcePrefix}index.ts.`);
      }
    }
  }
  return { imports, problems };
}

export async function gameBoundaryProblems(root: string) {
  const { imports, problems } = await gameImportReferences(root);
  const budget = occurrences(listedFiles(root, gameImportBaselineFile));
  for (const { from, to, line } of imports) {
    if (!consume(budget, `${from}\t${to}`))
      problems.push(`${from}:${line}: Game import of ${to} exceeds ${gameImportBaselineFile}.`);
  }
  for (const [row, count] of budget) {
    if (count)
      problems.push(`Remove ${count} unused row(s) from ${gameImportBaselineFile}: ${row}`);
  }
  return problems;
}
