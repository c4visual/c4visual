// The architecture rules of the root CLAUDE.md, checked by scripts/architecture.test.mjs. The
// package table ("May depend on") and the isomorphic packages are read from CLAUDE.md, so there
// is no second list to keep in step.
//
// `readRepository` reads the manifests and what every source file says (its imports, the members
// and the globals it uses) with Vite's parser, which vitest exports: no dependency of its own, and
// comments and strings never count. The rules take that plain data and return their findings as
// text, so a test plants a violation without writing a file.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { builtinModules } from "node:module";
import path from "node:path";
import { parseAst } from "vitest/node";

const SCOPE = "@c4visual/";

/** Node, DOM and network globals, the clock, randomness and locale-dependent formats. */
const IMPURE_GLOBALS = new Set([
  ...["process", "Buffer", "require", "module", "__dirname", "__filename", "global"],
  ...["window", "document", "navigator", "location", "localStorage", "sessionStorage"],
  ...["indexedDB", "self", "DOMParser", "XMLSerializer", "Worker", "requestAnimationFrame"],
  ...["fetch", "XMLHttpRequest", "WebSocket", "EventSource", "console", "globalThis"],
  ...["Date", "performance", "crypto", "setTimeout", "setInterval", "setImmediate", "Intl"],
]);

/** Members that are impure whatever they are called on, or on the object before the dot. */
const IMPURE_MEMBER = /^(?:.*\.(?:localeCompare|toLocale\w+)|Math\.random|process\.(?:env|cwd))$/;

/** What `import()` of anything but a plain string counts as: no manifest declares it. */
const COMPUTED = "(computed specifier)";

/** TypeScript nodes that hold expressions; every other `TS…` node is a type. */
const TYPED_EXPRESSIONS = new Set([
  "TSAsExpression",
  "TSSatisfiesExpression",
  "TSNonNullExpression",
  "TSTypeAssertion",
  "TSInstantiationExpression",
  "TSParameterProperty",
  "TSEnumDeclaration",
  "TSEnumBody",
  "TSEnumMember",
  "TSModuleDeclaration",
  "TSModuleBlock",
]);

/** Modules the host of an app provides: VS Code itself. */
const PROVIDED = new Map([["apps/vscode", ["vscode"]]]);

/** The documentation site is built and shipped as files, so all it uses is a devDependency. */
const BUILT_AHEAD = "apps/docs";

const byText = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

const isNodeBuiltin = (name) => name.startsWith("node:") || builtinModules.includes(name);

/** The package folder of a repository path: `packages/model/src/keys.ts` → `packages/model`. */
const packageOf = (file) => file.split("/").slice(0, 2).join("/");

/** The text of a string or of a template without placeholders, else undefined. */
function textOf(node) {
  if (node?.type === "Literal" && typeof node.value === "string") return node.value;
  if (node?.type === "TemplateLiteral" && node.quasis.length === 1)
    return node.quasis[0].value.cooked;
  return undefined;
}

/** The name behind `a.b`, `a["b"]` or a key, undefined when it is computed. */
const nameOf = (key, computed) => (computed ? undefined : key.name) ?? textOf(key);

/** Where a package keeps its sources; the documentation site has no `src`. */
const sourceFolder = (dir) => (dir === "apps/docs" ? `${dir}/.vitepress` : `${dir}/src`);

/** The names in a "May depend on" cell; notes in parentheses and after a `;` do not count. */
function namesOf(cell) {
  let text = cell;
  for (let before = ""; before !== text; ) {
    before = text;
    text = text.replace(/\([^()]*\)/g, "");
  }
  return text
    .split(";")[0]
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "—");
}

/** CLAUDE.md's package table: `packages/engine` → the packages it may depend on, by folder name. */
export function dependencyTable(claudeMd) {
  const lines = claudeMd.split(/\r?\n/);
  const head = lines.findIndex((line) => /^\| Package \|.*\| May depend on \|$/.test(line));
  if (head < 0) throw new Error("CLAUDE.md has no package table with the column May depend on");
  const table = new Map();
  for (const line of lines.slice(head + 2)) {
    if (!line.startsWith("|")) break;
    const cells = line.split("|").map((cell) => cell.trim());
    table.set(cells[1].replaceAll("`", ""), namesOf(cells.at(-2)));
  }
  return table;
}

/** The packages CLAUDE.md calls isomorphic, in its order. */
export function isomorphicPackages(claudeMd) {
  const sentence = /\*\*((?:`[\w-]+`,?\s+)+)are isomorphic\*\*/.exec(claudeMd);
  if (sentence === null) throw new Error("CLAUDE.md does not say which packages are isomorphic");
  return [...sentence[1].matchAll(/`([\w-]+)`/g)].map(([, name]) => `packages/${name}`);
}

/** Every package and app with its manifest, and what each of its source files says. */
export function readRepository(root) {
  const packages = new Map();
  const sources = new Map();
  for (const group of ["apps", "packages"]) {
    for (const name of readdirSync(path.join(root, group)).sort(byText)) {
      const dir = `${group}/${name}`;
      const manifest = path.join(root, dir, "package.json");
      if (!existsSync(manifest)) continue;
      packages.set(dir, JSON.parse(readFileSync(manifest, "utf8")));
      for (const file of sourceFiles(root, sourceFolder(dir))) {
        sources.set(file, readSource(file, readFileSync(path.join(root, file), "utf8")));
      }
    }
  }
  return { packages, sources };
}

function sourceFiles(root, folder) {
  return readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((entry) => {
    const file = `${folder}/${entry.name}`;
    // VitePress builds into .vitepress/cache and .vitepress/dist.
    if (entry.isDirectory())
      return /^(?:cache|dist)$/.test(entry.name) ? [] : sourceFiles(root, file);
    return /\.(?:[cm]?tsx?|css)$/.test(entry.name) ? [file] : [];
  });
}

/**
 * What one source file says, each entry with its `line`:
 * - `imports`: the `specifier` and its `kind`: `value`, `type`, `lazy` (a dynamic import, a
 *   worker's URL) or `style` (a style sheet's `@import` or a file of a package);
 * - `members`: `object.name` of every member it reads (`.name` when the object is no plain name)
 *   and `.name` for every property it destructures, and whether it is `called`; `a["b"]` is `a.b`;
 * - `globals`: the names it reads and never declares, so a parameter `process` is no global, and
 *   whether it is only the `owner` of a member above.
 */
export function readSource(file, text) {
  const starts = [0];
  for (let at = text.indexOf("\n"); at >= 0; at = text.indexOf("\n", at + 1)) starts.push(at + 1);
  const lineOf = (offset) => starts.findLastIndex((start) => start <= offset) + 1;
  const imports = [];
  if (file.endsWith(".css")) {
    for (const match of text.matchAll(
      /@import\s+"([^"]+)"|node_modules\/((?:@[^/]+\/)?[^/]+)\//g,
    )) {
      const line = lineOf(match.index);
      imports.push({ specifier: match[1] ?? match[2], kind: "style", line });
    }
    return { imports, members: [], globals: [] };
  }

  const members = [];
  const names = [];
  const declared = new Set();
  const addImport = (source, kind) => {
    if (!source) return;
    imports.push({ specifier: textOf(source) ?? COMPUTED, kind, line: lineOf(source.start) });
  };
  const declare = (pattern) => {
    if (pattern?.type === "Identifier") declared.add(pattern.name);
    else if (pattern?.type === "ObjectPattern") pattern.properties.forEach(declare);
    else if (pattern?.type === "ArrayPattern") pattern.elements.forEach(declare);
    else if (pattern?.type === "Property") declare(pattern.value);
    else if (pattern?.type === "AssignmentPattern") declare(pattern.left);
    else if (pattern?.type === "RestElement") declare(pattern.argument);
    else if (pattern?.type === "TSParameterProperty") declare(pattern.parameter);
  };
  const callees = new Set();
  const owners = new Set();
  const visit = (node, inType) => {
    if (Array.isArray(node)) {
      for (const child of node) visit(child, inType);
      return;
    }
    if (node === null || typeof node !== "object" || typeof node.type !== "string") return;
    const isType = inType || (node.type.startsWith("TS") && !TYPED_EXPRESSIONS.has(node.type));
    // A name that is no reference: `b` in `a.b`, `{ b: 1 }`, `export { b } from "./b"`.
    let skipped;
    switch (node.type) {
      case "ImportDeclaration":
      case "ExportNamedDeclaration":
      case "ExportAllDeclaration":
        // `import { type A }` is a value import: verbatimModuleSyntax keeps the statement.
        addImport(node.source, (node.importKind ?? node.exportKind) === "type" ? "type" : "value");
        if (node.type === "ImportDeclaration") {
          for (const { local } of node.specifiers) declared.add(local.name);
        }
        if (node.source) skipped = "specifiers";
        break;
      case "ImportExpression":
        addImport(node.source, "lazy");
        break;
      case "TSImportType":
        addImport(node.source, "type");
        break;
      case "TSImportEqualsDeclaration":
        // `import a = require("b")`; `import a = B.C` names no module.
        addImport(node.moduleReference.expression, node.importKind === "type" ? "type" : "value");
        declare(node.id);
        break;
      case "NewExpression": {
        const [url] = node.arguments;
        if (node.callee.name === "URL" && /^\.{1,2}\/.*\.[jt]sx?$/.test(textOf(url))) {
          addImport(url, "lazy");
        }
        break;
      }
      case "CallExpression":
        callees.add(node.callee);
        break;
      case "MemberExpression": {
        const name = nameOf(node.property, node.computed);
        if (name === undefined) break;
        members.push({
          name: `${node.object.name ?? ""}.${name}`,
          called: callees.has(node),
          line: lineOf(node.property.start),
        });
        owners.add(node.object);
        skipped = "property";
        break;
      }
      case "ObjectPattern":
        for (const { key, computed } of node.properties) {
          const name = key && nameOf(key, computed);
          if (name === undefined) continue;
          members.push({ name: `.${name}`, called: false, line: lineOf(key.start) });
        }
        break;
      case "Property":
      case "MethodDefinition":
      case "PropertyDefinition":
        if (!node.computed) skipped = "key";
        break;
      case "VariableDeclarator":
      case "ClassDeclaration":
      case "TSEnumDeclaration":
        declare(node.id);
        break;
      case "TSModuleDeclaration":
        // `declare global` declares no name.
        if (!node.global) declare(node.id);
        skipped = "id";
        break;
      case "TSEnumMember":
        if (!node.computed) skipped = "id";
        break;
      case "CatchClause":
        declare(node.param);
        break;
      case "FunctionDeclaration":
      case "FunctionExpression":
      case "ArrowFunctionExpression":
        declare(node.id);
        node.params.forEach(declare);
        break;
      case "Identifier":
        if (!isType)
          names.push({ name: node.name, owner: owners.has(node), line: lineOf(node.start) });
        break;
    }
    for (const key in node) if (key !== skipped) visit(node[key], isType);
  };
  visit(parseAst(text, { lang: file.endsWith("x") ? "tsx" : "ts" }, file).body, false);
  return { imports, members, globals: names.filter(({ name }) => !declared.has(name)) };
}

/** The imports of the package `dir` that name a package: its `name` and the `entry` behind it. */
function packageImports(dir, sources) {
  return [...sources].flatMap(([file, { imports }]) =>
    packageOf(file) !== dir
      ? []
      : imports
          .filter(({ specifier }) => !specifier.startsWith("."))
          .map(({ specifier, kind }) => {
            const parts = specifier.replace(/\?.*$/, "").split("/");
            const name = parts.splice(0, specifier.startsWith("@") ? 2 : 1).join("/");
            return { file, kind, name, entry: [".", ...parts].join("/") };
          }),
  );
}

/**
 * Workspace packages a package depends on or imports against the table, and imports past the
 * target's `exports` (a deep import).
 */
export function tableFindings({ packages, sources }, table) {
  const findings = [];
  for (const [dir, manifest] of packages) {
    const allowed = table.get(dir);
    if (allowed === undefined) {
      findings.push(`${dir} has no row in CLAUDE.md's package table`);
      continue;
    }
    const check = (from, name) => {
      if (!name.startsWith(SCOPE) || allowed.includes(name.slice(SCOPE.length))) return;
      findings.push(`${from} → ${name}: not in CLAUDE.md's package table`);
    };
    for (const name of Object.keys(manifest.dependencies ?? {})) check(`${dir}/package.json`, name);
    for (const { file, name, entry } of packageImports(dir, sources)) {
      check(file, name);
      const target = [...packages.values()].find((other) => other.name === name);
      if (target !== undefined && !Object.hasOwn(target.exports ?? {}, entry)) {
        findings.push(`${file} → ${name}/${entry.slice(2)}: not one of its exports`);
      }
    }
  }
  return findings.sort(byText);
}

/**
 * Imports of a package that is not declared where the import needs it (`dependencies` or
 * `peerDependencies`; types and style sheets, which only the build reads, also in
 * `devDependencies`), and entries of `dependencies` that no source names.
 */
export function manifestFindings({ packages, sources }) {
  const findings = new Set();
  for (const [dir, manifest] of packages) {
    const { dependencies = {}, peerDependencies = {}, devDependencies = {} } = manifest;
    const used = new Set();
    for (const { file, name, kind } of packageImports(dir, sources)) {
      used.add(name);
      if (isNodeBuiltin(name) || name in dependencies || name in peerDependencies) continue;
      if (PROVIDED.get(dir)?.includes(name)) continue;
      const atBuild = kind === "type" || kind === "style" || dir === BUILT_AHEAD;
      if (name in devDependencies && atBuild) continue;
      const only = name in devDependencies ? "only a devDependency" : "not declared";
      findings.add(`${file} → ${name}: ${only}`);
    }
    for (const name of Object.keys(dependencies)) {
      if (!used.has(name)) findings.add(`${dir}/package.json → ${name}: unused`);
    }
  }
  return [...findings].sort(byText);
}

/** The path a relative import names: `..` in `packages/a/src/b/c.ts` → `packages/a/src`. */
const targetOf = (file, specifier) =>
  path.posix.join(path.posix.dirname(file), specifier.replace(/\?.*$/, "")).replace(/\/$/, "");

/** Relative imports that leave their package's sources, as `file → target`. */
export function outsideImports({ sources }) {
  const found = [];
  for (const [file, { imports }] of sources) {
    const folder = sourceFolder(packageOf(file));
    for (const { specifier, kind } of imports) {
      if (!specifier.startsWith(".") || kind === "style") continue;
      const target = targetOf(file, specifier);
      if (target !== folder && !target.startsWith(`${folder}/`)) found.push(`${file} → ${target}`);
    }
  }
  return found.sort(byText);
}

/** The file a relative import names, if it is one of the sources. */
function resolveImport(file, specifier, sources) {
  const target = targetOf(file, specifier);
  const stem = target.replace(/\.js$/, "");
  return [target, `${stem}.ts`, `${stem}.tsx`, `${target}/index.ts`, `${target}/index.tsx`].find(
    (candidate) => sources.has(candidate),
  );
}

/**
 * Runtime imports between source files; types and lazy imports make no cycle at load time. With
 * `types`, the type imports too.
 */
export function fileGraph({ sources }, { types = false } = {}) {
  return new Map(
    [...sources].map(([file, { imports }]) => [
      file,
      imports
        .filter(({ kind }) => kind === "value" || (types && kind === "type"))
        .filter(({ specifier }) => specifier.startsWith("."))
        .map(({ specifier }) => resolveImport(file, specifier, sources))
        .filter((target) => target !== undefined),
    ]),
  );
}

/** The groups of nodes that reach each other (Tarjan), each sorted. */
export function cycles(graph) {
  const found = [];
  const index = new Map();
  const low = new Map();
  const stack = [];
  const connect = (node) => {
    index.set(node, index.size);
    low.set(node, index.get(node));
    stack.push(node);
    for (const next of graph.get(node) ?? []) {
      if (!index.has(next)) connect(next);
      if (stack.includes(next)) low.set(node, Math.min(low.get(node), low.get(next)));
    }
    if (low.get(node) !== index.get(node)) return;
    const group = stack.splice(stack.indexOf(node));
    if (group.length > 1 || graph.get(node)?.includes(node)) found.push(group.sort(byText));
  };
  for (const node of graph.keys()) if (!index.has(node)) connect(node);
  return found;
}

/** Node, DOM, network, clock, randomness and locale in the isomorphic `packages`' sources. */
export function impurities({ sources }, packages) {
  const findings = [];
  for (const [file, { imports, members, globals }] of sources) {
    if (!packages.includes(packageOf(file)) || file.includes("/src/generated/")) continue;
    const found = [
      ...imports
        .filter(({ specifier }) => isNodeBuiltin(specifier))
        .map((entry) => ({ ...entry, name: entry.specifier })),
      ...members.filter(({ name }) => IMPURE_MEMBER.test(name)),
      ...globals.filter(({ name }) => IMPURE_GLOBALS.has(name)),
      // `Math.max` is pure; `Math` under another name or destructured could be `Math.random`.
      ...globals.filter(({ name, owner }) => name === "Math" && !owner),
    ];
    for (const { name, line } of found) findings.push(`${file}:${line} ${name}`);
  }
  return findings.sort(byText);
}

/** The files among `sources` that use the member `name`, or only those that call it. */
export function filesUsing(sources, name, { called = false } = {}) {
  return [...sources]
    .filter(([, { members }]) =>
      members.some((member) => member.name.endsWith(`.${name}`) && (member.called || !called)),
    )
    .map(([file]) => file)
    .sort(byText);
}

/** A syntax node and everything below it. */
function* nodesOf(node) {
  if (node === null || typeof node !== "object") return;
  if (typeof node.type === "string") yield node;
  for (const key in node) yield* nodesOf(node[key]);
}

/**
 * The public methods of the class `className` in `text` that update a git ref: those that run
 * `git update-ref` (`updateRef` or its arguments), and those that use such a method.
 */
export function refWriters(text, className) {
  const found = [...nodesOf(parseAst(text, { lang: "ts" }).body)].find(
    ({ type, id }) => type === "ClassDeclaration" && id?.name === className,
  );
  if (found === undefined) throw new Error(`no class ${className}`);
  const methods = found.body.body
    .filter(({ key }) => key !== undefined)
    .map(({ key, computed, value, accessibility }) => {
      const nodes = [...nodesOf(value)];
      const callees = new Set(nodes.map(({ type, callee }) => type === "CallExpression" && callee));
      return {
        name: nameOf(key, computed),
        isPublic: accessibility !== "private" && key.type !== "PrivateIdentifier",
        runsUpdateRef: nodes.some(
          ({ type, elements }) =>
            type === "ArrayExpression" && elements.some((item) => textOf(item) === "update-ref"),
        ),
        uses: nodes
          .filter((node) => node.type === "MemberExpression")
          .filter((node) => node.object.type === "ThisExpression" || callees.has(node))
          .map(({ property, computed: byKey }) => nameOf(property, byKey)),
      };
    });
  const writers = new Set(["updateRef"]);
  for (let before = 0; before !== writers.size; ) {
    before = writers.size;
    for (const { name, runsUpdateRef, uses } of methods) {
      if (runsUpdateRef || uses.some((used) => writers.has(used))) writers.add(name);
    }
  }
  return methods
    .filter(({ name, isPublic }) => isPublic && writers.has(name))
    .map(({ name }) => name)
    .sort(byText);
}
