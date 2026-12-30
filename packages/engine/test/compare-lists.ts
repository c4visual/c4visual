// Compares `applyOperations` with the plain way (test/one-by-one.ts) on lists made up from a workspace
// (test/random-operations.ts). The same seed gives the same case. Used by test/apply-operations-same.test.ts with a few seeds;
// thousands of them, from the repository root:
//
//   node --import ./apps/server/src/resolve-hooks.ts packages/engine/test/compare-lists.ts <first seed> <number of lists> [muster|demo]
import { readdirSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import {
  type DocumentList,
  documentFileOf,
  documentList,
  type FileSet,
  type InterviewOperation,
  isDocumentPath,
  type OrgKey,
} from "@c4visual/model";
import { applyOperations } from "../src";
import { OneByOne, type OneByOneOptions } from "./one-by-one";
import { randomOf, randomOperation } from "./random-operations";

export type Example = "muster" | "demo";
const FOLDERS = { muster: "muster-fertigung", demo: "demo-company" };

/** What `applyOperations` reads of an example company, and the texts of its documents. */
export function readCompany(example: Example): { files: FileSet; documents: DocumentList } {
  const root = new URL(`../../../examples/${FOLDERS[example]}/`, import.meta.url);
  const paths = readdirSync(root, { recursive: true, encoding: "utf8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter(
      (path) => /^(catalog|departments)\/.*\.(c4v|bpmn|md)$/.test(path) || path === "c4visual.json",
    )
    .sort();
  const all = paths.map(
    (path) => [path, readFileSync(new URL(path, root), "utf8").replaceAll("\r\n", "\n")] as const,
  );
  return {
    files: new Map(all.filter(([path]) => !isDocumentPath(path))),
    documents: documentList(
      all
        .filter(([path]) => isDocumentPath(path))
        .map(([path, text]) => documentFileOf(path, text)),
    ),
  };
}

/** What a case was made of, to tell how much was compared. */
export interface Compared {
  readonly seed: number;
  readonly planned: number;
  readonly refused: number;
  readonly kinds: ReadonlySet<string>;
  readonly reasons: ReadonlySet<string>;
  /** What differs; empty when both ways answer the same. */
  readonly differences: readonly string[];
}

const DRAWING = "departments/vertrieb/processes/zeichnung.bpmn";

/** Compares both ways on the list that `seed` makes up from `company`. */
export async function compareList(
  seed: number,
  company: { files: FileSet; documents: DocumentList },
  length = 12,
): Promise<Compared> {
  const random = randomOf(seed);
  const files = new Map(company.files);
  const sources = [...files.keys()].filter((path) => /^departments\/.*\.c4v$/.test(path));
  const some = () => sources[Math.floor(random() * sources.length)] as string;
  // One case in ten has a file with a syntax error, one in ten a document without its `kind`.
  const special = random();
  if (special < 0.1) {
    const path = some();
    files.set(path, `${files.get(path)}\nsystem {{ "\n`);
  } else if (special < 0.2) {
    files.set(
      "catalog/ohne_art.c4v",
      'document ohne_art "Ohne Art" {\n  url "https://intranet.example.com/x"\n}\n',
    );
  }
  const departments = sources.map((path) => `org:${path.split("/")[1]}` as OrgKey);
  const options: OneByOneOptions = {
    ...(random() < 0.8 ? { documents: company.documents } : {}),
    ...(random() < 0.25
      ? {
          interview: {
            department: departments[Math.floor(random() * departments.length)] as OrgKey,
          },
        }
      : {}),
    ...(random() < 0.2
      ? {
          extraChanges: {
            upsert: [
              { path: DRAWING, content: "<not a drawing" },
              { path: "departments/vertrieb/documents/neu.md", content: "Neu\n" },
            ],
            delete: [],
          },
        }
      : {}),
  };

  const plain = await OneByOne.start(files, options);
  const list: InterviewOperation[] = [];
  const refusals: { index: number; operation: InterviewOperation; failure: unknown }[] = [];
  const recent: string[] = [];
  let known = new Set(Object.keys(plain.model.elements));
  for (let tries = 0; list.length < length && tries < length * 12; tries++) {
    const operation = randomOperation(random, { model: plain.model, recent });
    let failure: unknown;
    try {
      failure = await plain.plan(operation);
    } catch {
      // What no schema lets through, such as a statement a planner cannot write: not a case.
      continue;
    }
    if (failure !== undefined) {
      refusals.push({ index: list.length, operation, failure });
      continue;
    }
    list.push(operation);
    const keys = Object.keys(plain.model.elements);
    recent.push(...keys.filter((key) => !known.has(key)));
    known = new Set(keys);
  }

  const differences: string[] = [];
  const compare = (what: string, actual: unknown, expected: unknown) => {
    if (isDeepStrictEqual(actual, expected)) return;
    const fields = Object.keys(expected as object).filter(
      (name) =>
        !isDeepStrictEqual(
          (actual as Record<string, unknown>)[name],
          (expected as Record<string, unknown>)[name],
        ),
    );
    differences.push(`${what}: ${fields.join(", ")}`);
  };
  const expected = await plain.result();
  compare("the list", await applyOperations(files, list, options), expected);
  // Refused ones at their place in the list, one of each reason at most, so that the index and the reason are compared.
  const seen = new Set<string>();
  for (const { index, operation, failure } of refusals) {
    const key = `${(failure as { reason: string }).reason} ${operation.op}`;
    if (seen.has(key) || seen.size >= 4) continue;
    seen.add(key);
    const withRefused = [...list.slice(0, index), operation, ...list.slice(index)];
    compare(`refused ${key} at ${index}`, await applyOperations(files, withRefused, options), {
      ok: false,
      index,
      failure,
    });
  }
  // Two halves, one after the other, leave the same files as the whole list.
  if (options.interview === undefined && options.extraChanges === undefined && list.length > 1) {
    const half = Math.floor(list.length / 2);
    const first = await applyOperations(files, list.slice(0, half), options);
    if (!first.ok) differences.push("the first half is refused");
    else {
      const between = new Map([...files].filter(([path]) => !first.deleted.includes(path)));
      for (const [path, content] of first.files) between.set(path, content);
      const documents = options.documents?.filter(({ path }) => !first.deleted.includes(path));
      const second = await applyOperations(
        between,
        list.slice(half),
        documents === undefined ? {} : { documents },
      );
      if (!second.ok) differences.push("the second half is refused");
      else {
        const after = new Map([...between].filter(([path]) => !second.deleted.includes(path)));
        for (const [path, content] of second.files) after.set(path, content);
        if (!isDeepStrictEqual(new Map([...after].sort()), new Map([...plain.current].sort())))
          differences.push("two halves leave other files");
      }
    }
  }
  return {
    seed,
    planned: list.length,
    refused: seen.size,
    kinds: new Set(list.map(({ op }) => op)),
    reasons: new Set([...seen].map((key) => key.split(" ")[0] as string)),
    differences,
  };
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/test/compare-lists.ts")) {
  const [first = "1", count = "10", example = "muster"] = process.argv.slice(2);
  const company = readCompany(example as Example);
  const kinds = new Set<string>();
  const reasons = new Set<string>();
  let [planned, refused, different] = [0, 0, 0];
  const began = Date.now();
  for (let seed = Number(first); seed < Number(first) + Number(count); seed++) {
    const one = await compareList(seed, company);
    planned += one.planned;
    refused += one.refused;
    for (const kind of one.kinds) kinds.add(kind);
    for (const reason of one.reasons) reasons.add(reason);
    if (one.differences.length > 0) {
      different++;
      console.log(`seed ${seed} (${example}): ${one.differences.join(" | ")}`);
    }
  }
  console.log(
    `${example}: ${count} lists from seed ${first}, ${planned} operations planned, ${refused} refused ones compared, ${kinds.size} kinds, ${reasons.size} reasons (${[...reasons].sort().join(", ")}), ${different} lists differ, ${Math.round((Date.now() - began) / 1000)} s`,
  );
  if (different > 0) process.exitCode = 1;
}
