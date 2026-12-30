// Holds the sources to the architecture rules of the root CLAUDE.md (scripts/architecture.mjs):
// the package table, no cycles, no deep imports, no unused dependency, isomorphic packages without
// IO, clock, randomness or locale, and the files that may move a git ref (ADR-0021). A finding is
// fixed in the source; a deliberate exception is a new line in one of the lists below.

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import {
  cycles,
  dependencyTable,
  fileGraph,
  filesUsing,
  impurities,
  isomorphicPackages,
  manifestFindings,
  outsideImports,
  readRepository,
  readSource,
  refWriters,
  tableFindings,
} from "./architecture.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const claudeMd = readFileSync(new URL("../CLAUDE.md", import.meta.url), "utf8");

// Read once for the whole file, outside the tests' time.
const repository = readRepository(root);
const table = dependencyTable(claudeMd);
const isomorphic = isomorphicPackages(claudeMd);

/** A repository of a few files, with a manifest `{ name, ...manifest }` per package. */
function planted(files, manifests = {}) {
  const packages = new Map();
  for (const [dir, manifest] of Object.entries(manifests)) {
    packages.set(dir, { name: `@c4visual/${dir.split("/")[1]}`, ...manifest });
  }
  const sources = Object.entries(files).map(([file, text]) => [file, readSource(file, text)]);
  return { packages, sources: new Map(sources) };
}

test("CLAUDE.md's package table has a row for every package and app, and only for those", () => {
  expect([...table.keys()].sort()).toEqual([...repository.packages.keys()].sort());
  const folders = [...repository.packages.keys()].map((dir) => dir.split("/")[1]);
  for (const [dir, allowed] of table) {
    for (const name of allowed) expect(folders, `${dir}: "${name}"`).toContain(name);
  }
});

test("notes in a cell of the package table are no dependencies", () => {
  const markdown = [
    "| Package | Responsibility | May depend on |",
    "|---|---|---|",
    "| `packages/a` | One | — |",
    "| `apps/b` | Two | a (its `x()`, and (nested) y), c; d in tests only |",
    "",
    "| `packages/z` | Another table | a |",
  ].join("\n");
  expect([...dependencyTable(markdown)]).toEqual([
    ["packages/a", []],
    ["apps/b", ["a", "c"]],
  ]);
  expect(() => dependencyTable("| Package |")).toThrow("no package table");
  expect(() => isomorphicPackages("nothing")).toThrow("isomorphic");
});

test("packages import only what the table allows, through the target's exports", () => {
  expect(tableFindings(repository, table)).toEqual([]);
});

test("an import against the table, a deep import and a package without a row are found", () => {
  const repo = planted(
    {
      "packages/views/src/a.ts": 'import { compile } from "@c4visual/engine";',
      "packages/views/src/b.ts": 'const later = import("@c4visual/engine/classify");',
      "packages/views/src/c.ts": 'export type { Key } from "@c4visual/model/src/keys";',
      "packages/views/src/d.ts": '// import "@c4visual/engine"\nimport "@c4visual/model";',
      "packages/views/src/e.css": '@import "@c4visual/engine";',
      "packages/views/src/f.ts": "const later = import(`@c4visual/engine`);",
      "packages/views/src/g.ts": 'import engine = require("@c4visual/engine");',
    },
    {
      "packages/model": { exports: { ".": "./src/index.ts" } },
      "packages/engine": {
        dependencies: { "@c4visual/views": "workspace:*" },
        exports: { ".": "./src/index.ts", "./classify": "./src/classify.ts" },
      },
      "packages/views": { devDependencies: { "@c4visual/engine": "workspace:*" } },
      "packages/new": {},
    },
  );
  const rows = new Map([
    ["packages/model", []],
    ["packages/engine", ["model"]],
    ["packages/views", ["model"]],
  ]);
  expect(tableFindings(repo, rows)).toEqual([
    "packages/engine/package.json → @c4visual/views: not in CLAUDE.md's package table",
    "packages/new has no row in CLAUDE.md's package table",
    "packages/views/src/a.ts → @c4visual/engine: not in CLAUDE.md's package table",
    "packages/views/src/b.ts → @c4visual/engine: not in CLAUDE.md's package table",
    "packages/views/src/c.ts → @c4visual/model/src/keys: not one of its exports",
    "packages/views/src/e.css → @c4visual/engine: not in CLAUDE.md's package table",
    "packages/views/src/f.ts → @c4visual/engine: not in CLAUDE.md's package table",
    "packages/views/src/g.ts → @c4visual/engine: not in CLAUDE.md's package table",
  ]);
});

test("sources import only declared dependencies, and every dependency is used", () => {
  expect(manifestFindings(repository)).toEqual([
    // The opt-in persona evaluation (`pnpm eval-interview`) runs from the checkout, never bundled.
    "apps/server/src/ai/eval/persona-runtime.ts → @electric-sql/pglite: only a devDependency",
  ]);
});

test("reading and writing Markdown use one version of each library", () => {
  // packages/markdown reads with them, apps/web writes: two versions would be two ideas of one tree.
  const lock = readFileSync(new URL("../pnpm-lock.yaml", import.meta.url), "utf8");
  const versions = new Set(lock.match(/^ {2}(?:mdast|micromark)[\w-]*@[\d.]+(?=:)/gm));
  const names = [...versions].map((version) => version.trim().split("@")[0]).sort();
  expect(names).toContain("mdast-util-gfm-table");
  expect(names).toEqual([...new Set(names)]);
});

test("an undeclared, a dev-only, an unused and an unreadable dependency are found", () => {
  const repo = planted(
    {
      "packages/a/src/a.ts": [
        'import { readFileSync } from "node:fs";',
        'import { z } from "zod";',
        'import type { Model } from "@c4visual/model";',
        'import { model } from "@c4visual/model";',
        'import type { Rows } from "typed";',
        'export * from "peer/sub";',
        'import left from "left";',
        "const right = import(`right`);",
        "const any = import(name);",
        "import inner = left.inner;",
      ].join("\n"),
      "packages/a/src/b.ts": `const other = import(\`@c4visual/\${name}\`);`,
    },
    {
      "packages/a": {
        dependencies: { zod: "1", fflate: "1" },
        peerDependencies: { peer: "1" },
        devDependencies: { "@c4visual/model": "workspace:*", typed: "1" },
      },
    },
  );
  expect(manifestFindings(repo)).toEqual([
    "packages/a/package.json → fflate: unused",
    "packages/a/src/a.ts → (computed specifier): not declared",
    "packages/a/src/a.ts → @c4visual/model: only a devDependency",
    "packages/a/src/a.ts → left: not declared",
    "packages/a/src/a.ts → right: not declared",
    "packages/a/src/b.ts → (computed specifier): not declared",
  ]);
});

test("relative imports stay inside their package's sources", () => {
  expect(outsideImports(repository)).toEqual([
    "apps/cli/src/version.ts → package.json",
    // The documentation site shares three build-time modules (the table's note on apps/docs).
    "apps/docs/.vitepress/build.ts → apps/server/src/web/help.ts",
    "apps/docs/.vitepress/config.mts → apps/web/vite-plugins/font-license-guard.ts",
    "apps/docs/.vitepress/config.mts → apps/web/vite-plugins/same-origin-fonts.ts",
    "apps/knowledge/src/config.ts → package.json",
    "apps/server/src/version.ts → package.json",
    "apps/web/src/lib/version.ts → package.json",
  ]);
  const repo = planted({
    "packages/bpmn/src/a.ts": 'export { layoutView } from "../../views/src/index";',
    "packages/bpmn/src/b.ts": 'import { helper } from "../test/helper";',
    "packages/bpmn/src/c/d.ts": 'import { a } from "../a";',
    "packages/bpmn/src/e.ts": 'new Worker(new URL("../../views/src/w.ts", import.meta.url));',
    "packages/bpmn/src/f.ts": "new Worker(new URL(`../../views/src/w.ts`, import.meta.url));",
    "packages/bpmn/src/g.ts": 'import { a } from ".";\nimport { b } from "./";',
    "packages/bpmn/src/h/i.ts": 'import { a } from "..";\nimport { b } from "../..";',
  });
  expect(outsideImports(repo)).toEqual([
    "packages/bpmn/src/a.ts → packages/views/src/index",
    "packages/bpmn/src/b.ts → packages/bpmn/test/helper",
    "packages/bpmn/src/e.ts → packages/views/src/w.ts",
    "packages/bpmn/src/f.ts → packages/views/src/w.ts",
    "packages/bpmn/src/h/i.ts → packages/bpmn",
  ]);
});

test("no cycle between packages, nor between a package's files at runtime", () => {
  const packages = new Map(
    [...table].map(([dir, allowed]) => [dir, allowed.map((name) => `packages/${name}`)]),
  );
  expect(cycles(packages)).toEqual([]);
  expect(cycles(fileGraph(repository))).toEqual([]);
});

test("the server's database schema is on no cycle, its types included", () => {
  // A type from a service would tie every file that reads the schema to that service's imports.
  const schema = "apps/server/src/db/schema.ts";
  const graph = fileGraph(repository, { types: true });
  expect(graph.get(schema)).toContain("apps/server/src/proposals/push-plan.ts");
  expect(cycles(graph).filter((group) => group.includes(schema))).toEqual([]);
});

test("a cycle is found over several files; types and lazy imports make none", () => {
  const repo = planted({
    "apps/web/src/a.tsx": 'import { b } from "./b";\nexport const a = () => <p>{b}</p>;',
    "apps/web/src/b.ts": 'export { c as b } from "./c";',
    "apps/web/src/c/index.ts": 'import { a } from "../a.js";',
    "apps/web/src/d.ts": 'import type { E } from "./e";\nconst e = () => import("./e");',
    "apps/web/src/e.ts": 'import { d } from "./d.ts";',
    "apps/web/src/self.ts": 'import * as self from "./self";',
    "apps/web/src/f/index.ts": 'export { g } from "./g";',
    "apps/web/src/f/g.ts": 'import { f } from "./";',
  });
  expect(cycles(fileGraph(repo))).toEqual([
    ["apps/web/src/a.tsx", "apps/web/src/b.ts", "apps/web/src/c/index.ts"],
    ["apps/web/src/self.ts"],
    ["apps/web/src/f/g.ts", "apps/web/src/f/index.ts"],
  ]);
});

test("the isomorphic packages use no Node, DOM or network API, clock, randomness or locale", () => {
  expect(isomorphic).toEqual([
    "packages/model",
    "packages/dsl",
    "packages/bpmn",
    "packages/engine",
    "packages/views",
    "packages/diagnostic-text",
    "packages/context-pack",
    "packages/markdown",
  ]);
  expect(impurities(repository, isomorphic)).toEqual([]);
});

test.each([
  ['import { readFileSync } from "node:fs";', "node:fs"],
  ['import path from "path";', "path"],
  ["const at = Date.now();", "Date"],
  ["const at = new Date().toISOString();", "Date"],
  ["const id = Math.random();", "Math.random"],
  ["const { random } = Math;", "Math"],
  ["const { random: r } = Math;", "Math"],
  ["const M = Math;", "Math"],
  ['const id = Math["random"]();', "Math.random"],
  ["const id = Math[`random`]();", "Math.random"],
  ["const id = Math[name]();", "Math"],
  ["enum E { A = Date.now() }", "Date"],
  ["namespace N { export const at = Date.now(); }", "Date"],
  ["const fs = import(`node:fs`);", "node:fs"],
  ["const id = crypto.randomUUID();", "crypto"],
  ["names.sort((a, b) => a.localeCompare(b));", "a.localeCompare"],
  ['names.sort((a, b) => a["localeCompare"](b));', "a.localeCompare"],
  ['const { "localeCompare": compare } = name;', ".localeCompare"],
  ["const upper = (name) => name.trim().toLocaleUpperCase();", ".toLocaleUpperCase"],
  ["const text = new Intl.NumberFormat().format(1);", "Intl"],
  ["const home = (process) => process.env;", "process.env"],
  ["const width = window.innerWidth as number;", "window"],
  ["const answer = await fetch(url);", "fetch"],
])("the isomorphic packages may not say: %s", (text, name) => {
  const file = "packages/model/src/a.ts";
  const found = impurities(planted({ [file]: `\n${text}` }), isomorphic);
  expect(found).toContain(`${file}:2 ${name}`);
});

test("comments, strings, types, property names and declared names are no impurity", () => {
  const text = [
    "// Never localeCompare, never Date.now().",
    'const hint = "Math.random()";',
    "interface Window { readonly document: string; fetch(): void }",
    "export function keys(process: Process, { location }: Step, ...window: string[]) {",
    "  return [process.id, location, window, { document: hint }, step.module];",
    "}",
    'const size = Math.max(1, Math["min"](2, 3));',
    "declare global { interface Date { readonly now: typeof Math } }",
    "enum Place { window, document = 2 }",
  ].join("\n");
  const files = { "packages/model/src/a.ts": text, "apps/server/src/a.ts": "Date.now();" };
  expect(impurities(planted(files), isomorphic)).toEqual([]);
});

// Who may move a git ref: `ModelService`'s commit functions and `GitWorkspace`'s writers take no
// proof that the caller ran `authorizeChange` and the write gate (ADR-0021). Before a file joins a
// list, check that it does both first; a new write channel normally calls `commitChanges`,
// `applyEdits` or the proposal service instead.
const PROPOSALS = "apps/server/src/proposals/proposal-service.ts";
// A part of the proposal service: it restores a branch only at a commit it has verified against the
// participant's accepted attempt, and removes one only at its base.
const INTERVIEW_SUBMISSION = "apps/server/src/proposals/interview-submission.ts";
// Another part of it: it finishes only writes that were authorized and gated before their intent.
const RECOVERY = "apps/server/src/proposals/recovery.ts";
const MODELS = "apps/server/src/model/model-service.ts";
const INTENTS = "apps/server/src/model/direct-commit-intents.ts";
const SCENARIOS = "apps/server/src/write/scenarios.ts";
const EVALUATION = "apps/server/src/ai/eval/persona-runtime.ts";

const REF_WRITERS = {
  // ModelService
  commitFiles: [
    PROPOSALS,
    "apps/server/src/upload/uploads.ts",
    "apps/server/src/write/commit-changes.ts",
    "apps/server/src/write/edits.ts",
    "apps/server/src/write/imports.ts",
    "apps/server/src/write/instruction-warnings.ts",
    "apps/server/src/write/review-status.ts",
  ],
  createSnapshot: ["apps/server/src/demo/load-demo.ts", "apps/server/src/routes/snapshots.ts"],
  // GitWorkspace; `commitMerge` is ModelService's too, `commit` DirectCommitIntents'.
  commit: [EVALUATION, INTENTS, MODELS, PROPOSALS],
  commitMerge: [MODELS, PROPOSALS, SCENARIOS],
  createBranch: [INTERVIEW_SUBMISSION, PROPOSALS, SCENARIOS],
  fastForwardBranch: [PROPOSALS],
  deleteBranch: [INTERVIEW_SUBMISSION, PROPOSALS, RECOVERY, SCENARIOS],
  createRef: [RECOVERY],
  createDemoRefs: ["apps/server/src/demo/load-demo-refs.ts"],
  archiveBranch: [RECOVERY, SCENARIOS],
  restoreBranch: [SCENARIOS],
  createTag: [MODELS],
  removeCommitReceipt: [INTENTS],
  // git push: the pre-receive hook authorizes and gates it (ADR-0024).
  service: ["apps/server/src/routes/git.ts"],
};

/** Too common as a property (`result.commit`): only calls count. */
const CALLS_ONLY = new Set(["commit", "service"]);

/** The sources of the packages that can reach a `GitWorkspace`. */
const withWorkspace = new Map(
  [...repository.sources].filter(([file]) => {
    const manifest = repository.packages.get(file.split("/").slice(0, 2).join("/"));
    return "@c4visual/workspace" in (manifest.dependencies ?? {});
  }),
);

test.each(Object.entries(REF_WRITERS))("only the listed files use %s", (name, files) => {
  expect(filesUsing(withWorkspace, name, { called: CALLS_ONLY.has(name) })).toEqual(files);
});

test("the list names every public method of GitWorkspace that updates a ref", () => {
  const text = readFileSync(
    new URL("../packages/workspace/src/git/git-workspace.ts", import.meta.url),
    "utf8",
  );
  const writers = refWriters(text, "GitWorkspace");
  expect(writers).toContain("commit");
  for (const name of writers) expect(Object.keys(REF_WRITERS)).toContain(name);
});

test("a method that updates a ref is found however it is written, a reader and a private one not", () => {
  const text = `export class GitWorkspace {
    async plain(a: string) { return this.updateRef([a]); }
    async generic<T>(a: T) { return this.compareAndSwap(a); }
    public async marked(a: string) { return this.compareAndSwap(a); }
    static async opened(a: string) { return new GitWorkspace().marked(a); }
    async direct(a: string) { return this.git(["update-ref", a]); }
    async wrapper(a: string) { return this.direct(a); }
    field = async (a: string) => this.wrapper(a);
    async read(a: string) { return (await this.git(["show-ref", a])).plain; }
    private async compareAndSwap(a: unknown) { return this.updateRef([a]); }
    private async updateRef(args: unknown[]) { return this.git(args); }
    #hidden(a: string) { return this.direct(a); }
  }`;
  expect(refWriters(text, "GitWorkspace")).toEqual([
    "direct",
    "field",
    "generic",
    "marked",
    "opened",
    "plain",
    "wrapper",
  ]);
  expect(() => refWriters(text, "Other")).toThrow("no class Other");
});

test("only the planning of a list leaves files unlinked: editors and the compile link at once (#870)", () => {
  expect(filesUsing(repository.sources, "updateUnlinked")).toEqual([
    "packages/engine/src/apply-operations.ts",
  ]);
});

test("a call, an alias and a destructured commit function are found, a commit id is not", () => {
  const { sources } = planted({
    "apps/server/src/a.ts": "await deps.models\n  .commitFiles(request);",
    "apps/server/src/b.ts": "const { commitFiles } = deps.models;",
    "apps/server/src/c.ts": "const write = deps.models.commitFiles;",
    "apps/server/src/d.ts": "// models.commitFiles()\nconst id = result.commit;",
    "apps/server/src/e.ts": "await workspace.commit(request);",
    "apps/server/src/f.ts": 'await deps.models["commitFiles"](request);',
  });
  expect(filesUsing(sources, "commitFiles")).toEqual([
    "apps/server/src/a.ts",
    "apps/server/src/b.ts",
    "apps/server/src/c.ts",
    "apps/server/src/f.ts",
  ]);
  expect(filesUsing(sources, "commit", { called: true })).toEqual(["apps/server/src/e.ts"]);
});

test("the knowledge container has two ways out: the server, and the one that checks each connection (#662)", () => {
  /** Whatever opens a connection, whether it comes from Node or from a package. */
  const NETWORK =
    /^(?:node:)?(?:net|tls|http|https|http2|dgram|dns)(?:\/|$)|^(?:undici|ws|axios|got)$/;
  const outward = ({ imports, globals }) =>
    imports.some(({ specifier, kind }) => kind !== "type" && NETWORK.test(specifier)) ||
    globals.some(({ name }) => ["fetch", "WebSocket", "EventSource"].includes(name));
  const files = (sources) =>
    [...sources].flatMap(([file, source]) =>
      file.startsWith("apps/knowledge/src/") && outward(source) ? [file] : [],
    );
  expect(files(repository.sources).sort()).toEqual([
    "apps/knowledge/src/server-client.ts",
    // Only to compare addresses.
    "apps/knowledge/src/web/addresses.ts",
    "apps/knowledge/src/web/client.ts",
    "apps/knowledge/src/web/connection.ts",
  ]);
  const { sources } = planted({
    "apps/knowledge/src/a.ts": 'import { request } from "node:https";',
    "apps/knowledge/src/b.ts": "await fetch(address);",
    "apps/knowledge/src/c.ts": 'const dns = await import("dns/promises");',
    "apps/knowledge/src/d.ts": 'import type { Socket } from "node:net";\n// fetch(address)',
  });
  expect(files(sources)).toEqual([
    "apps/knowledge/src/a.ts",
    "apps/knowledge/src/b.ts",
    "apps/knowledge/src/c.ts",
  ]);
});
