// Versions and histories written by hand for the pure rules of documents: no git, no database, no server.
import { type CompileResult, compile } from "@c4visual/engine";
import { contentIdOf } from "@c4visual/model";
import { type HistoryFacts, RefHistory } from "../src/documents/history.ts";
import { WORKSPACE_CONFIG } from "./model-fixtures.ts";

export type Renames = Readonly<Record<string, Readonly<Record<string, string>>>>;

/**
 * The history of the newest of `commits`, each with its parents, the oldest first. `renames` and `moves`: what a commit renamed, by
 * the commit. `elements`: the keys a version has; one that is not named has every key.
 */
export function historyWith(
  commits: Readonly<Record<string, readonly string[]>>,
  facts: Partial<Omit<HistoryFacts, "parents" | "renames" | "moves" | "own" | "elements">> & {
    readonly renames?: Renames;
    readonly moves?: Renames;
    readonly own?: readonly string[];
    readonly elements?: Readonly<Record<string, readonly string[]>>;
    /** Collects the versions that were read. */
    readonly read?: string[];
  } = {},
): RefHistory {
  const parents = new Map(Object.entries(commits).reverse());
  const steps = (named: Renames = {}) =>
    Object.entries(named).map(([commit, later]) => ({
      commit,
      later: new Map(Object.entries(later)),
    }));
  const [head] = parents.keys();
  return RefHistory.of(head as string, {
    parents,
    renames: steps(facts.renames),
    moves: steps(facts.moves),
    own: new Set(facts.own),
    recorded: facts.recorded ?? [],
    updates: facts.updates ?? [],
    elements: async (commit) => {
      facts.read?.push(commit);
      const keys = facts.elements?.[commit];
      return { has: (key) => keys === undefined || keys.includes(key) };
    },
  });
}

/** `count` commits one after the other: `c0`, `c1` … */
export const line = (count: number): Record<string, string[]> =>
  Object.fromEntries(
    Array.from({ length: count }, (_, index) => [
      `c${index}`,
      index === 0 ? [] : [`c${index - 1}`],
    ]),
  );

export const EINKAUF = "departments/einkauf/einkauf.c4v";
export const TEXT = "departments/einkauf/bestellen.md";
export const DOCUMENT = "document:einkauf.bestellen";
export const PROCESS = "process:p2p";

/** A department with one process and one document, as the file that declares them. */
export function einkauf(
  options: {
    readonly id?: string;
    readonly file?: string;
    readonly describes?: readonly string[];
    /** Its steps with what stands in them; `undefined`: as in the first version. */
    readonly steps?: Readonly<Record<string, string>>;
  } = {},
): string {
  const { id = "bestellen", file = "bestellen.md", describes = ["bestellen"] } = options;
  const steps = options.steps ?? { bestellen: "system erp", freigeben: "manual" };
  return `department einkauf "Einkauf" {
  process p2p "Purchase-to-Pay" {
${Object.entries(steps)
  .map(([step, body]) => `    step ${step} "${step}" { ${body} }\n`)
  .join("")}  }
  document ${id} "Bestellen" {
    kind work_instruction
    file "${file}"
${describes.map((step) => `    describes p2p step "${step}"\n`).join("")}  }
}
`;
}

/** The compiled version with the department `declared` and the text of its document. `neu`: the id of the catalog's second system. */
export function version(
  declared = einkauf(),
  text = "Alt.\n",
  { neu = "neu" }: { readonly neu?: string } = {},
): Promise<CompileResult> {
  return compile(
    new Map([
      ["c4visual.json", WORKSPACE_CONFIG],
      ["catalog/organization.c4v", 'company muster "Muster GmbH" {\n}\n'],
      [
        "catalog/systems.c4v",
        `system erp "ERP" {\n  category erp\n}\nsystem ${neu} "Neues ERP" {\n  category erp\n}\n`,
      ],
      [EINKAUF, declared],
    ]),
    [{ path: TEXT, id: contentIdOf(text) }],
  );
}
