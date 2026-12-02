import { readdirSync, readFileSync, statSync } from "node:fs";
import { type CompileResult, compile } from "@c4visual/engine";
import type { FileSet } from "@c4visual/model";

/** `examples/muster-fertigung`, the golden fixture (root CLAUDE.md). */
const EXAMPLE = new URL("../../../examples/muster-fertigung/", import.meta.url);

/** Every file of the example workspace, as POSIX paths in path order. */
export function readExample(): FileSet {
  const paths = readdirSync(EXAMPLE, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, EXAMPLE)).isFile())
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(new URL(path, EXAMPLE), "utf8")]));
}

export const EXAMPLE_FILES = readExample();

let example: Promise<CompileResult> | undefined;

/** The example compiled once per test file. */
export function compiledExample(): Promise<CompileResult> {
  example ??= compile(EXAMPLE_FILES);
  return example;
}

/** `examples/demo-company`, the larger demo company people see (root CLAUDE.md). */
const DEMO_COMPANY = new URL("../../../examples/demo-company/", import.meta.url);

/** Every file of the demo company, as POSIX paths in path order. */
export function readDemoCompany(): FileSet {
  const paths = readdirSync(DEMO_COMPANY, { recursive: true, encoding: "utf8" })
    .map((name) => name.replaceAll("\\", "/"))
    .filter((name) => statSync(new URL(name, DEMO_COMPANY)).isFile())
    .sort();
  return new Map(paths.map((path) => [path, readFileSync(new URL(path, DEMO_COMPANY), "utf8")]));
}
