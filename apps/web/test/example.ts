/**
 * The golden example workspace (examples/muster-fertigung), compiled with the engine like the
 * server compiles it. Files are bundled by Vite (`?raw`), so no Node APIs are needed.
 */
import type { BpmnCoverage } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf, documentList } from "@c4visual/model";
import type { Compiled } from "../src/features/views/compiled";
import { deriveAndLayout } from "../src/features/views/worker/derive";
import { nameDocuments } from "./workspace-documents";

const PREFIX = "../../../examples/muster-fertigung/";

const raw = import.meta.glob<string>(
  [
    "../../../examples/muster-fertigung/**/*.c4v",
    "../../../examples/muster-fertigung/**/*.bpmn",
    "../../../examples/muster-fertigung/c4visual.json",
  ],
  { query: "?raw", import: "default", eager: true },
);

const texts = import.meta.glob<string>(
  ["../../../examples/muster-fertigung/{catalog,departments}/**/*.md"],
  { query: "?raw", import: "default", eager: true },
);

const byPath = (files: Record<string, string>): ReadonlyMap<string, string> =>
  new Map(
    Object.entries(files)
      .map(([path, content]) => [path.slice(PREFIX.length), content] as const)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  );

/** The example's workspace files by POSIX path (`catalog/systems.c4v`), sorted. */
export const EXAMPLE_FILES = byPath(raw);

/** The texts of the example's documents by path: the mocked server lists them with its files. */
export const EXAMPLE_DOCUMENTS = byPath(texts);
nameDocuments(EXAMPLE_FILES, EXAMPLE_DOCUMENTS);

/** The same as the compiler takes them. */
export const EXAMPLE_DOCUMENT_LIST = documentList(
  [...EXAMPLE_DOCUMENTS].map(([path, text]) => documentFileOf(path, text)),
);

export const EXAMPLE_COMMIT = "1111111111111111111111111111111111111111";

// Compiled while the first test file that needs it loads, once per test worker (test files share
// their worker, see vitest.config.ts), so no test spends its timeout on it.
const compiled: CompileResult = await compile(EXAMPLE_FILES, EXAMPLE_DOCUMENT_LIST);

// The first layout in a worker loads ELK and runs it cold, several times slower than the next
// ones; on a busy CI runner that landed inside the first view test's find* waits. One
// layout here keeps it out of the tests.
await deriveAndLayout(compiled, {
  type: "landscape",
  level: "L0",
  grouping: "isa95",
  audience: "management",
  filters: {},
  ref: "main",
});

/** The example's compile result (compiled once per test worker). */
export function compiledExample(): Promise<CompileResult> {
  return Promise.resolve(compiled);
}

/** The example as the web app holds it (`Compiled`), at `EXAMPLE_COMMIT`. */
export async function exampleCompiled(): Promise<Compiled> {
  const result = await compiledExample();
  return {
    commit: EXAMPLE_COMMIT,
    model: result.model,
    diagnostics: result.diagnostics,
    stepSequences: result.stepSequences,
    bpmnCoverage: result.bpmnCoverage as readonly BpmnCoverage[],
  };
}
