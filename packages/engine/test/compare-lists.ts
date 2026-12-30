// Compares `applyOperations` with the plain way (test/one-by-one.ts) on lists made up from a workspace
// (test/random-operations.ts). The same seed gives the same case. Used by test/apply-operations-same.test.ts with a few seeds;
// thousands of them, from the repository root:
//
//   node --import ./apps/server/src/resolve-hooks.ts packages/engine/test/compare-lists.ts <first seed> <number of lists> <muster|demo> [and so on]
//
// A list has 12 operations, `demo:500` makes it 500.
import { readdirSync, readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import {
  applyWorkspaceEdit,
  createWorkspaceSession,
  isEditFailure,
  planKeepingDocuments,
} from "@c4visual/dsl";
import {
  type DocumentList,
  documentFileOf,
  documentList,
  type FileSet,
  type InterviewOperation,
  isDocumentPath,
  type OrgKey,
} from "@c4visual/model";
import { linksOf } from "../../dsl/test/links-of";
import { applyOperations } from "../src";
import { OneByOne, type OneByOneOptions } from "./one-by-one";
import { DRAWING_KINDS, randomOf, randomOperation } from "./random-operations";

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
  /** Whether an operation met a process on a drawing that the list had deleted. */
  readonly metDeletedDrawing: boolean;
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
  // Three cases in ten have a file whose syntax tree is partial, which no operation may edit: plainly broken, a document
  // without its `kind`, or a statement that swallowed the next line's keyword. The last is an error only while nothing has
  // that name, and `ensureDepartment` can give it to a department. The first operations aim at these files.
  const special = random();
  const recent: string[] = [];
  if (special < 0.1) {
    const path = some();
    files.set(path, `${files.get(path)}\nsystem {{ "\n`);
    recent.push(`org:${path.split("/")[1]}`);
  } else if (special < 0.2) {
    files.set(
      "catalog/ohne_art.c4v",
      'document ohne_art "Ohne Art" {\n  url "https://intranet.example.com/x"\n}\n',
    );
    recent.push("document:ohne_art");
  } else if (special < 0.3) {
    files.set("catalog/halb.c4v", 'system halb "Halb" {\n  owner\n  unit\n}\n');
    recent.push("element:halb", "element:halb", "org:unit");
  }
  // In most cases a department names things that are not there yet: operations declare, shadow and remove some of these ids
  // (`IDS` of random-operations.ts), so the same text names something else after them.
  if (random() < 0.7) {
    const department = some().split("/")[1] as string;
    files.set(
      `departments/${department}/zz_offen.c4v`,
      `department ${department} {
  uses neu, portal, erp, crm
  role x1 "X" { uses liste_2, lager }
  process offen "Offen" {
    step a "A" { system portal reads kunde, material }
    step b "B" { system liste_2 writes liste_2 performedBy x1 }
    step c "C" { calls o2c }
  }
}
`,
    );
    recent.push("process:offen", `role:${department}.x1`);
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

  const drawings = new Map(
    [...files]
      .filter(([path]) => path.endsWith(".bpmn"))
      .map(([path, xml]) => [
        path,
        [...xml.matchAll(/<(?:\w+:)?(?:\w*[tT]ask|callActivity) [^>]*?id="([^"]+)"/g)].map(
          ([, id]) => id as string,
        ),
      ]),
  );
  // One list in five is about processes and their drawings only, and half of those begin with #882: a process goes with its
  // drawing, and another one is pointed at that file. In the other lists few operations meet at one drawing.
  const kinds = random() < 0.2 ? DRAWING_KINDS : undefined;
  const plain = await OneByOne.start(files, options);
  const list: InterviewOperation[] = [];
  const refusals: { index: number; operation: InterviewOperation; failure: unknown }[] = [];
  let known = new Set(Object.keys(plain.model.elements));
  const begin: InterviewOperation[] = [];
  const processes = Object.values(plain.model.elements).flatMap((element) =>
    element?.kind === "process" ? [element] : [],
  );
  const drawn = processes.filter(({ bpmnFile }) => bpmnFile !== undefined);
  if (kinds !== undefined && drawn.length > 0 && processes.length > 1 && random() < 0.5) {
    const gone = drawn[Math.floor(random() * drawn.length)] as (typeof drawn)[number];
    const others = processes.filter((process) => process !== gone);
    const other = others[Math.floor(random() * others.length)] as (typeof others)[number];
    begin.push(
      { op: "removeProcess", process: gone.key, removeReferences: true },
      { op: "setProcessBpmn", process: other.key, bpmn: gone.bpmnFile as string },
    );
    recent.push(other.key, other.key, other.key);
  }
  for (let tries = 0; list.length < length && tries < length * 12; tries++) {
    const operation =
      begin.shift() ?? randomOperation(random, { model: plain.model, recent, drawings }, kinds);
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
  const first = ({ index, failure }: (typeof refusals)[number]) =>
    index > 0 && (failure as { reason: string }).reason === "file_has_errors" ? 0 : 1;
  for (const { index, operation, failure } of refusals.sort((a, b) => first(a) - first(b))) {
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
  differences.push(...(await compareStates(files, list, random)));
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
    metDeletedDrawing: plain.metDeletedDrawing,
    differences,
  };
}

/**
 * After each operation every link of every file, in a session that links at once and in one that links when read. The second
 * is read in some of the states only, so that links worked out in one state are there when a later one changes what they name.
 */
async function compareStates(
  files: FileSet,
  list: readonly InterviewOperation[],
  random: () => number,
): Promise<string[]> {
  const sources = [...files].filter(([path]) => /^(catalog|departments)\/.*\.c4v$/.test(path));
  const [atOnce, whenRead] = [createWorkspaceSession(), createWorkspaceSession()];
  let { linked } = await atOnce.load(sources);
  await whenRead.load(sources);
  let current: ReadonlyMap<string, string> = new Map(sources);
  const differences: string[] = [];
  for (const [index, operation] of list.entries()) {
    const { plan } = planKeepingDocuments(linked, operation);
    // Without the hints some operations are refused here; the ones after them still change the workspace.
    if (isEditFailure(plan)) continue;
    const next = applyWorkspaceEdit(current, {
      ...plan,
      deletes: plan.deletes.filter((path) => current.has(path)),
    });
    const change = {
      upsert: [...next].filter(
        ([path, text]) => path.endsWith(".c4v") && current.get(path) !== text,
      ),
      delete: [...current.keys()].filter((path) => path.endsWith(".c4v") && !next.has(path)),
    };
    linked = (await atOnce.update(change)).linked;
    const unlinked = await whenRead.updateUnlinked(change);
    current = next;
    if (random() < 0.4) continue;
    const [expected, actual] = [linksOf(linked.files), linksOf(unlinked.files)];
    const at = expected.findIndex((line, i) => line !== actual[i]);
    if (at !== -1 || expected.length !== actual.length) {
      differences.push(`links after ${index} ${operation.op}: ${expected[at]} | ${actual[at]}`);
      break;
    }
  }
  const [expected, actual] = [linked, (await whenRead.update({})).linked];
  if (
    !isDeepStrictEqual(linksOf(actual.files), linksOf(expected.files)) ||
    !isDeepStrictEqual(actual.diagnostics, expected.diagnostics)
  )
    differences.push("the workspace linked at the end");
  return differences;
}

async function compareMany(
  first: number,
  count: number,
  example: Example,
  length: number | undefined,
): Promise<void> {
  const company = readCompany(example);
  const kinds = new Set<string>();
  const reasons = new Set<string>();
  let [planned, refused, different, deletedDrawing] = [0, 0, 0, 0];
  const began = Date.now();
  for (let seed = first; seed < first + count; seed++) {
    const one = await compareList(seed, company, length);
    planned += one.planned;
    refused += one.refused;
    if (one.metDeletedDrawing) deletedDrawing++;
    for (const kind of one.kinds) kinds.add(kind);
    for (const reason of one.reasons) reasons.add(reason);
    if (one.differences.length > 0) {
      different++;
      process.exitCode = 1;
      console.log(
        `seed ${seed} (${example}${one.metDeletedDrawing ? ", met a deleted drawing" : ""}): ${one.differences.join(" | ")}`,
      );
    }
  }
  console.log(
    `${example}: ${count} lists from seed ${first}, ${planned} operations planned, ${refused} refused ones compared, ${kinds.size} kinds, ${reasons.size} reasons (${[...reasons].sort().join(", ")}), ${deletedDrawing} lists met a deleted drawing, ${different} lists differ, ${Math.round((Date.now() - began) / 1000)} s`,
  );
}

if (process.argv[1]?.replaceAll("\\", "/").endsWith("/test/compare-lists.ts")) {
  const rest = process.argv.slice(2);
  for (let i = 0; i < rest.length; i += 3) {
    const [example, length] = (rest[i + 2] ?? "muster").split(":");
    await compareMany(
      Number(rest[i]),
      Number(rest[i + 1]),
      example === "demo" ? "demo" : "muster",
      length === undefined ? undefined : Number(length),
    );
  }
}
