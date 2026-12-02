// Genuine planner output over common bases, then real Git/proposal refresh exercises.
// Seed every base/side once with fast-import; each test copies it and resets only its refs.
// Each side's merge into the base is seeded too (`merged`), the tree the app's first merge
// writes, so the refresh and the final merge are a test of their own that starts after it.
import { applyOperations } from "@c4visual/engine";
import type { AddLocalInterface, AddLocalSystem, ElementKey } from "@c4visual/model";
import { withTrailers } from "../src/write/trailers.ts";
import {
  proposalCommit,
  type SeedEntry,
  type SeededRepository,
  useSeededRepository,
} from "./git-seed.ts";
import { EXAMPLE_DIR, readTree, WORKSPACE_CONFIG } from "./model-fixtures.ts";

export const INSERTION_CASES = [
  "different-existing-kinds",
  "same-kind-separated",
  "same-kind-adjacent",
  "missing-kinds",
  "empty-department",
  "one-line-department",
  "walkthrough",
] as const;
export type InsertionCaseName = (typeof INSERTION_CASES)[number];
/** Whether the second proposal merges cleanly after the first, or conflicts. */
export const INSERTION_EXPECTED: Readonly<Record<InsertionCaseName, "clean" | "conflicted">> = {
  "different-existing-kinds": "clean",
  "same-kind-separated": "clean",
  "same-kind-adjacent": "conflicted",
  "missing-kinds": "conflicted",
  "empty-department": "conflicted",
  "one-line-department": "conflicted",
  walkthrough: "conflicted",
};
type Addition = AddLocalSystem | AddLocalInterface;
const FILE = "departments/vertrieb/vertrieb.c4v";
const department = "org:vertrieb" as const;
/** The Expert of test/proposal-refresh.test.ts, who merges. */
const MERGER = { name: "Erika Expert", email: "erika@example.invalid" };
const TOOL: AddLocalSystem = {
  op: "addLocalSystem",
  department,
  name: "Preisliste Ersatzteile",
  category: "spreadsheet",
  usedBy: ["role:vertrieb.aussendienst"],
};
// The unedited German form suggestion is "Angebot CRM → ERP" (data-flow-form.tsx).
const FLOW: AddLocalInterface = {
  op: "addLocalInterface",
  department,
  name: "Angebot CRM → ERP",
  source: "element:crm",
  target: "element:erp",
  carries: ["data:angebot"],
};
const roleAndUses = `  role aussendienst "Außendienst" {
    count 5
    uses crm
  }

  uses dms "Original purpose"
`;
const system = (id: string) => `  // Keep system ${id}.
  local system ${id} "${id}" {
    description "Existing ${id}; keep this text."
    category spreadsheet
    external
  }
`;
const flow = (id: string) => `  // Keep interface ${id}.
  local interface ${id} crm -> erp "${id}" {
    description "Existing ${id}; keep this text."
    protocol api
    format json
    trigger ondemand
    carries angebot
  }
`;
const process = `  // Keep this complete process.
  process original "Original process" {
    description "An unchanged process separates these sections."
    step first "Original step" { system erp }
  }
`;
const dept = (inside: string) => `// Before department Ä 🌍.
department vertrieb "Vertrieb" {
  description "Original department; do not rewrite."

${inside}} // After department.
`;
function base(text: string): Record<string, string> {
  return {
    "c4visual.json": WORKSPACE_CONFIG,
    "catalog/organization.c4v": 'company muster "Muster GmbH" {}\n',
    "catalog/systems.c4v":
      'system erp "ERP" { category erp }\nsystem crm "CRM" { category crm }\nsystem dms "DMS" {}\n',
    "catalog/data.c4v": 'transactionData angebot "Angebot" { origin crm }\n',
    "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" { uses erp }\n',
    [FILE]: text,
  };
}
interface PreparedInsertion {
  readonly baseFiles: Readonly<Record<string, string>>;
  readonly firstFiles: Readonly<Record<string, string>>;
  readonly secondFiles: Readonly<Record<string, string>>;
  readonly resolvedText: string;
  readonly keys: readonly ElementKey[];
  readonly expected: "clean" | "conflicted";
  readonly index: number;
}
async function planned(files: Readonly<Record<string, string>>, operations: readonly Addition[]) {
  const result = await applyOperations(new Map(Object.entries(files)), operations);
  if (!result.ok) throw new Error(`Insertion fixture refused: ${JSON.stringify(result)}`);
  if (result.deleted.length !== 0 || result.introduced.some(({ severity }) => severity === "error"))
    throw new Error(`Insertion fixture introduces errors: ${JSON.stringify(result.introduced)}`);
  if (result.files.size !== 1 || !result.files.has(FILE))
    throw new Error("Unexpected insertion fixture paths");
  return result;
}
export function useInsertionFixtures() {
  const prepared = new Map<InsertionCaseName, PreparedInsertion>();
  const source = useSeededRepository(
    async () => {
      const example = Object.fromEntries(await readTree(EXAMPLE_DIR));
      const specs: readonly {
        name: InsertionCaseName;
        files: Readonly<Record<string, string>>;
        first: Addition;
        second: Addition;
      }[] = [
        {
          name: "different-existing-kinds",
          files: base(dept(`${roleAndUses}\n${system("tool_m")}\n${flow("bridge_m")}\n${process}`)),
          first: TOOL,
          second: FLOW,
        },
        {
          name: "same-kind-separated",
          files: base(
            dept(
              roleAndUses +
                "\n" +
                system("a_tool") +
                "\n" +
                system("m_tool") +
                "\n" +
                system("z_tool") +
                "\n" +
                process,
            ),
          ),
          first: { ...TOOL, id: "b_tool", name: "First added tool", usedBy: [] },
          second: { ...TOOL, id: "y_tool", name: "Second added tool", usedBy: [] },
        },
        {
          name: "same-kind-adjacent",
          files: base(dept(`${roleAndUses}\n${system("a_tool")}\n${system("m_tool")}\n${process}`)),
          first: { ...TOOL, id: "b_tool", name: "First added tool", usedBy: [] },
          second: { ...TOOL, id: "c_tool", name: "Second added tool", usedBy: [] },
        },
        {
          name: "missing-kinds",
          files: base(dept(`${roleAndUses}\n${process}`)),
          first: TOOL,
          second: FLOW,
        },
        {
          name: "empty-department",
          files: base('department vertrieb "Vertrieb" {\n}\n'),
          first: { ...TOOL, usedBy: [] },
          second: FLOW,
        },
        {
          name: "one-line-department",
          files: base('// Keep prefix.\ndepartment vertrieb "Vertrieb" {} // Keep suffix.\n'),
          first: { ...TOOL, usedBy: [] },
          second: FLOW,
        },
        { name: "walkthrough", files: example, first: TOOL, second: FLOW },
      ];
      const seeds: SeedEntry[] = [];
      for (const spec of specs) {
        const first = await planned(spec.files, [spec.first]);
        const second = await planned(spec.files, [spec.second]);
        const together = await planned(spec.files, [spec.first, spec.second]);
        const keys = [spec.first, spec.second].map((operation) => {
          const element = Object.values(together.result.model.elements).find(
            (item) =>
              item.name === operation.name &&
              item.provenance.department === department &&
              item.kind === (operation.op === "addLocalSystem" ? "system" : "interface"),
          );
          if (!element) throw new Error("Missing added fixture element");
          return element.key;
        });
        const index = seeds.length;
        prepared.set(spec.name, {
          baseFiles: spec.files,
          firstFiles: Object.fromEntries(first.files),
          secondFiles: Object.fromEntries(second.files),
          resolvedText: together.files.get(FILE) as string,
          keys,
          expected: INSERTION_EXPECTED[spec.name],
          index,
        });
        seeds.push(
          { ref: `matrix/${spec.name}/base`, parent: null, files: spec.files },
          {
            ...proposalCommit({
              number: 1,
              parent: index,
              files: Object.fromEntries(first.files),
              author: { name: "Vera Vertrieb", email: "vera@example.invalid" },
            }),
            ref: `matrix/${spec.name}/first`,
          },
          {
            ...proposalCommit({
              number: 2,
              parent: index,
              files: Object.fromEntries(second.files),
              author: { name: "Vera Vertrieb", email: "vera@example.invalid" },
            }),
            ref: `matrix/${spec.name}/second`,
          },
          // Proposal 1 or 2 merged into the base as the app merges it: a merge commit whose tree
          // is the proposal head's (only the proposal changed since the base).
          ...([1, 2] as const).map(
            (number): SeedEntry => ({
              ref: `matrix/${spec.name}/merged-${number}`,
              parent: index,
              merge: index + number,
              files: Object.fromEntries((number === 1 ? first : second).files),
              author: MERGER,
              message: withTrailers(
                `Vertrieb anpassen\n\nMerges proposal #${number} (proposal/${number}) into main.`,
                { origin: "merge", proposal: number },
              ),
            }),
          ),
        );
      }
      return seeds;
    },
    // The copies answer repeated object reads and follow their own ref moves: the
    // server is their only writer besides writeCommits.
    { answerRepeats: true, followRefs: true },
  );
  return (
    name: InsertionCaseName,
  ): PreparedInsertion & {
    readonly seed: SeededRepository;
    /** The base, proposal 1's head and proposal 2's head. */
    readonly heads: readonly [string, string, string];
    /** The base after proposal 1, or proposal 2, merged into it. */
    readonly merged: readonly [string, string];
  } => {
    const fixture = prepared.get(name);
    if (!fixture) throw new Error("Insertion fixture not prepared");
    const seed = source();
    const commits = seed.commits.slice(fixture.index, fixture.index + 5);
    if (commits.length !== 5) throw new Error("Insertion fixture commits missing");
    const [base, first, second, mergedFirst, mergedSecond] = commits as [
      string,
      string,
      string,
      string,
      string,
    ];
    return {
      ...fixture,
      seed,
      heads: [base, first, second],
      merged: [mergedFirst, mergedSecond],
    };
  };
}
