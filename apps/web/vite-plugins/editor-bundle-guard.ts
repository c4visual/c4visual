import { gzipSync } from "node:zlib";
import type { Plugin, Rolldown } from "vite";

/**
 * Management and KeyUser pages never download the editor or the modeler: fails `vite build`
 * when the initial download (the entry chunks and everything they import statically, which
 * `index.html` loads and preloads) holds a module of an editor package, or when the editor's
 * chunks or a worker grow beyond their gzip budgets (`EDITOR_BUDGETS`, measured). TanStack's
 * autoCodeSplitting already keeps every route lazy; this guard catches the accidental static
 * import. Runs on every build, so the Docker image (CI jobs `docker` and `e2e`) cannot ship it.
 * Tests: test/editor-bundle-guard.test.ts. Budgets: apps/web/CLAUDE.md, Editor.
 */
export function editorBundleGuard(budgets: EditorBudgets = EDITOR_BUDGETS): Plugin {
  return {
    name: "c4visual:editor-bundle-guard",
    apply: "build",
    // After Vite's worker and CSS plugins have emitted the worker files and the stylesheets.
    enforce: "post",
    generateBundle(_options, bundle) {
      const problems = editorBundleProblems(bundle, budgets);
      if (problems.length > 0) {
        this.error(
          "The editor must stay out of the initial bundle and inside its budgets " +
            "(apps/web/CLAUDE.md, Editor):\n" +
            problems.map((problem) => `  ${problem}`).join("\n"),
        );
      }
    },
  };
}

/** gzip budgets in bytes, from measurements plus a little headroom. */
export interface EditorBudgets {
  /** The editor's JS chunks together: every lazy chunk that holds an editor module. */
  editorJs: number;
  /** The stylesheets those chunks import. */
  editorCss: number;
  /**
   * Per worker file, keyed by its name without the hash: `editor.worker` for
   * `assets/editor.worker-<hash>.js`. A worker without a key has no budget.
   */
  workers: Readonly<Record<string, number>>;
}

const KIB = 1024;

/**
 * Measured gzip on first open: editor JS 1,040 KiB (core 589, `features/register.all` 290,
 * api 97, client + protocol 32, German texts 30), CSS 28 KiB, language-server worker 151 KiB,
 * Monaco's editor worker 91 KiB. The language server runs in the working-copy worker
 * (`src/features/working-copy/worker/working-copy.worker.ts`, editor-language-worker), which also
 * runs the engine's `compile()` (web-working-copy-worker). Measured with Vite 8.3.5
 * (minified, one file): `compile` alone 156 KiB, `compile` + `langium/lsp` +
 * `vscode-languageserver/browser` 205 KiB; with spec 1.3 (value streams, their rules and edit
 * operations) 245.4 KiB; with spec 1.6 (documents) 249.8 KiB, with their edit operations (#562)
 * 252.3 KiB. Its budget is keyed by that file's name.
 */
export const EDITOR_BUDGETS: EditorBudgets = {
  editorJs: 1100 * KIB,
  editorCss: 32 * KIB,
  workers: {
    "working-copy.worker": 257 * KIB,
    "editor.worker": 100 * KIB,
  },
};

/** Packages of the editor and the modeler: one module of them in the initial download fails it. */
const FORBIDDEN_PACKAGES = [
  "monaco-editor",
  "monaco-languageclient",
  "langium",
  // The editor's LSP client and the language server's connection (ADR-0028).
  "vscode-languageserver",
  "vscode-languageserver-protocol",
  "vscode-jsonrpc",
];

/** The editor's modules in a lazy chunk: Monaco, the LSP client and `src/features/editor/`. */
const EDITOR_PACKAGES = ["monaco-editor", "vscode-languageserver-protocol", "vscode-jsonrpc"];
const EDITOR_SOURCE = /\/src\/features\/editor\//;

/** A module id with `/` separators and no query or virtual-module prefix. */
function normalize(moduleId: string): string {
  return moduleId.replace(/^\0/, "").replace(/\\/g, "/").replace(/\?.*$/, "");
}

/** The npm package of a module id (`@scope/name` or `name`) and the path inside it. */
function packageOf(moduleId: string): { name: string; path: string } | undefined {
  const id = normalize(moduleId);
  const at = id.lastIndexOf("/node_modules/");
  if (at < 0) return undefined;
  const parts = id.slice(at + "/node_modules/".length).split("/");
  const scoped = parts[0]?.startsWith("@") ?? false;
  const name = (scoped ? parts.slice(0, 2) : parts.slice(0, 1)).join("/");
  return { name, path: parts.slice(scoped ? 2 : 1).join("/") };
}

/**
 * The forbidden package a module belongs to, as a short label (`langium`, `@codingame/*`,
 * `bpmn-js/lib/Modeler`), or undefined. bpmn-js itself is allowed: the process journey uses the
 * NavigatedViewer; only the Modeler (and its prebuilt bundle) is editor code.
 */
export function forbiddenPackage(moduleId: string): string | undefined {
  const pkg = packageOf(moduleId);
  if (pkg === undefined) return undefined;
  if (FORBIDDEN_PACKAGES.includes(pkg.name)) return pkg.name;
  if (pkg.name.startsWith("@codingame/")) return "@codingame/*";
  // The editor of documents (#568): it loads with its page.
  if (pkg.name.startsWith("prosemirror-")) return "prosemirror-*";
  if (pkg.name === "bpmn-js" && /^(lib\/Modeler(\.js)?|dist\/bpmn-modeler[^/]*)$/.test(pkg.path)) {
    return "bpmn-js/lib/Modeler";
  }
  return undefined;
}

/**
 * Whether a module is part of the editor (its chunk counts against `editorJs`): Monaco, the LSP
 * client packages, or a source file under `src/features/editor/` (outside `node_modules`).
 */
export function isEditorModule(moduleId: string): boolean {
  const pkg = packageOf(moduleId);
  if (pkg !== undefined) return EDITOR_PACKAGES.includes(pkg.name);
  return EDITOR_SOURCE.test(normalize(moduleId));
}

/**
 * The chunks of the initial download, each with its import chain from an entry chunk
 * (`["assets/index.js", "assets/utils.js"]`): the entries and, transitively, their static imports.
 * Dynamic imports are lazy and not followed.
 */
export function initialChunks(bundle: Rolldown.OutputBundle): Map<string, string[]> {
  const chains = new Map<string, string[]>();
  const queue: string[] = [];
  for (const file of sortedFiles(bundle)) {
    if (file.type === "chunk" && file.isEntry) {
      chains.set(file.fileName, [file.fileName]);
      queue.push(file.fileName);
    }
  }
  // Breadth first, so each chain is a shortest one.
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    const chunk = bundle[next];
    if (chunk?.type !== "chunk") continue;
    const chain = chains.get(next) ?? [next];
    for (const imported of [...chunk.imports].sort()) {
      if (chains.has(imported)) continue;
      chains.set(imported, [...chain, imported]);
      queue.push(imported);
    }
  }
  return chains;
}

/** What breaks a rule, as `<where>: <what>` lines in a stable order (none: the build passes). */
export function editorBundleProblems(
  bundle: Rolldown.OutputBundle,
  budgets: EditorBudgets = EDITOR_BUDGETS,
): string[] {
  const initial = initialChunks(bundle);
  const problems: string[] = [];

  // 1. No editor or modeler package in the initial download.
  for (const [fileName, chain] of [...initial].sort(([a], [b]) => compare(a, b))) {
    const chunk = bundle[fileName];
    if (chunk?.type !== "chunk") continue;
    const found = new Map<string, string[]>();
    for (const moduleId of chunk.moduleIds) {
      const label = forbiddenPackage(moduleId);
      if (label !== undefined) found.set(label, [...(found.get(label) ?? []), normalize(moduleId)]);
    }
    for (const [label, modules] of [...found].sort(([a], [b]) => compare(a, b))) {
      const first = shortModuleId([...modules].sort()[0] ?? "");
      const more = modules.length > 1 ? ` and ${modules.length - 1} more` : "";
      problems.push(
        `initial bundle ${chain.join(" → ")}: contains ${label} (${first}${more}); ` +
          "import it dynamically from the editor's route",
      );
    }
  }

  // 2. The editor's lazy chunks and their stylesheets stay inside their budgets.
  const editorChunks = sortedFiles(bundle).filter(
    (file): file is Rolldown.OutputChunk =>
      file.type === "chunk" && !initial.has(file.fileName) && file.moduleIds.some(isEditorModule),
  );
  const editorJs = sum(editorChunks.map((chunk) => gzipSize(chunk.code)));
  if (editorJs > budgets.editorJs) {
    problems.push(
      `editor JS ${editorChunks.map((chunk) => chunk.fileName).join(", ")}: ` +
        `${kib(editorJs)} gzip, budget ${kib(budgets.editorJs)}`,
    );
  }
  const cssFiles = [
    ...new Set(editorChunks.flatMap((chunk) => [...(chunk.viteMetadata?.importedCss ?? [])])),
  ].sort();
  const editorCss = sum(
    cssFiles.map((fileName) => {
      const file = bundle[fileName];
      return file?.type === "asset" ? gzipSize(file.source) : 0;
    }),
  );
  if (editorCss > budgets.editorCss) {
    problems.push(
      `editor CSS ${cssFiles.join(", ")}: ${kib(editorCss)} gzip, budget ${kib(budgets.editorCss)}`,
    );
  }

  // 3. Each budgeted worker stays inside its budget. Vite emits workers as `.js` assets.
  for (const file of sortedFiles(bundle)) {
    if (file.type !== "asset" || !file.fileName.endsWith(".js")) continue;
    const name = workerName(file.fileName);
    const budget = budgets.workers[name];
    if (budget === undefined) continue;
    const size = gzipSize(file.source);
    if (size > budget) {
      problems.push(`worker ${file.fileName}: ${kib(size)} gzip, budget ${kib(budget)}`);
    }
  }

  return problems;
}

/** `editor.worker` for `assets/editor.worker-B2x_Kd9a.js`: the file name without hash and `.js`. */
export function workerName(fileName: string): string {
  const base = fileName.slice(fileName.lastIndexOf("/") + 1);
  return base.replace(/-[A-Za-z0-9_-]{8}\.js$/, "").replace(/\.js$/, "");
}

/** gzip size in bytes, at zlib's default level like Vite's own size report. */
export function gzipSize(source: string | Uint8Array): number {
  return gzipSync(typeof source === "string" ? Buffer.from(source) : source).length;
}

function sortedFiles(
  bundle: Rolldown.OutputBundle,
): (Rolldown.OutputChunk | Rolldown.OutputAsset)[] {
  return Object.values(bundle).sort((a, b) => compare(a.fileName, b.fileName));
}

/** `node_modules/langium/lib/index.js` instead of the absolute pnpm path. */
function shortModuleId(moduleId: string): string {
  const at = moduleId.lastIndexOf("/node_modules/");
  return at < 0 ? moduleId : moduleId.slice(at + 1);
}

function kib(bytes: number): string {
  return `${(bytes / KIB).toFixed(1)} KiB`;
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
