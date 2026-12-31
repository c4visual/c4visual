// What both tours merge one after the other (#1061), carried out on the demo company with the edit operations the forms send and the server's own merge: whether a step has a conflict that the tour does not speak of.
// The steps are those of docs/getting-started/tour.md and docs/de/getting-started/tour.md, "As the key user of Sales" to "snapshot and scenario"; #1 and #2 are the proposals `pnpm demo up` seeds.
import { readFile } from "node:fs/promises";
import { applyOperations, type CompileResult, compile } from "@c4visual/engine";
import type { EditOperation } from "@c4visual/model";
import type { FileSet, GitWorkspace, MergeTreeResult } from "@c4visual/workspace";
import { beforeAll, describe, expect, test } from "vitest";
import { translateDemo } from "../src/demo/demo-exchange.ts";
import { inLanguage, readDemoLayer } from "../src/demo/demo-layer.ts";
import { isWholeFile } from "../src/proposals/review.ts";
import { DEMO_DIR } from "./demo-company.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";

const read = (path: string) => readFile(new URL(`../../../${path}`, import.meta.url), "utf8");
const empty = useSeededRepository([], { answerRepeats: true, followRefs: true });
const VERTRIEB = "departments/vertrieb/vertrieb.c4v";
const AUTHOR = { name: "Tour", email: "tour@example.invalid" };

const TOURS = {
  de: {
    ...{ tour: "docs/de/getting-started/tour.md", proposals: "scripts/demo-proposals.json" },
    tool: "Preisliste Ersatzteile",
  },
  en: {
    ...{ tour: "docs/getting-started/tour.md", proposals: "scripts/demo-proposals-en.json" },
    tool: "Spare parts price list",
  },
} as const;

/** "Roles", step 4 of the key user: the people, or one system more. */
const ROLE = "role:vertrieb.vertriebsleitung";
const PEOPLE: EditOperation = { op: "updateRole", role: ROLE, count: 4 };
const SYSTEM: EditOperation = { op: "addUsage", by: ROLE, target: "element:plm" };

/** What the tour says of the steps above. Whoever changes one of them carries the step out here first. */
const SENTENCES = {
  de: [
    "die Zahl der **Personen** der Vertriebsleitung ändern oder **System hinzufügen**",
    "(#5). Er ist **veraltet**, weil #1 und das Übernehmen `main` geändert haben, aber der Bereich sagt **Ohne Konflikte**.",
    "Übernehmen Sie #2 von Markus Becker und den Rollen-Vorschlag (#6). Die Preisliste Ersatzteile (#4) sagt danach **Konflikt in 1 Datei**",
    "die Beschreibung des CRM in `catalog/systems.c4v`",
    "bietet **Aus main aktualisieren**. Am Beispielunternehmen läuft es sofort, ohne Konflikt.",
  ],
  en: [
    "change the Head of Sales' number of **People** or **Add system**",
    "**No conflicts**.",
    "merge #2 by Markus Becker and the roles proposal (#6). The spare parts price list (#4) then says **Conflict in 1 file**",
    "the CRM's description in `catalog/systems.c4v`",
    "offers **Update from main**. On the demo company it runs at once, without a conflict.",
  ],
} as const;

describe.each(["de", "en"] as const)("the tour in %s", (language) => {
  const { tour, proposals, tool } = TOURS[language];
  let workspace: GitWorkspace;
  /** Each proposal of the tour, on `main` as it was loaded. */
  let commits: Readonly<Record<string, string>>;
  let main: string;

  const changed = async (
    files: FileSet,
    operations: readonly EditOperation[],
    base?: CompileResult,
  ) => {
    const applied = await applyOperations(files, operations, base === undefined ? {} : { base });
    if (!applied.ok) throw new Error(`${operations[applied.index]?.op}: ${applied.failure.reason}`);
    return Object.fromEntries(
      [...applied.files].filter(([path, text]) => files.get(path) !== text),
    );
  };
  beforeAll(async () => {
    const steps = await readDemoLayer(DEMO_DIR, inLanguage(language, translateDemo));
    const filesOf = (ref: string) => {
      const step = steps.findLast((one) => one.kind === "commit" && one.ref === ref);
      if (step?.kind !== "commit") throw new Error(`no ${ref}`);
      return step.files;
    };
    const files = filesOf("main");
    const base = await compile(files);
    const seeded = JSON.parse(await read(proposals)).proposals as { operations: EditOperation[] }[];
    const asked: Record<string, readonly EditOperation[]> = {
      first: seeded[0]?.operations ?? [],
      second: seeded[1]?.operations ?? [],
      ...{ roles: [PEOPLE, SYSTEM], people: [PEOPLE], system: [SYSTEM] },
      flow: [
        {
          ...{ op: "addLocalInterface", department: "org:vertrieb", name: "ERP → ERP" },
          ...{ source: "element:erp", target: "element:erp_montage" },
          carries: ["data:kundenauftrag"],
        },
      ],
      tool: [
        {
          ...{ op: "addLocalSystem", department: "org:vertrieb", name: tool },
          ...{ category: "spreadsheet", usedBy: ["role:vertrieb.vertriebsleitung"] },
        },
      ],
    };
    const copy = await empty().copy({ forFile: true });
    workspace = copy.workspace;
    const names = Object.keys(asked);
    const [first = "", scenario = "", ...others] = await writeCommits(copy.repoPath, [
      { ref: "main", parent: null, files: Object.fromEntries(files) },
      {
        ref: "scenario/soll-2027",
        parent: 0,
        files: Object.fromEntries(filesOf("scenario/soll-2027")),
      },
      ...(await Promise.all(
        names.map(async (name, index) => ({
          ...{ ref: `proposal/${index + 1}`, parent: 0 },
          files: await changed(files, asked[name] ?? [], base),
        })),
      )),
    ]);
    main = first;
    commits = {
      scenario,
      ...Object.fromEntries(names.map((name, at) => [name, others[at] ?? ""])),
    };
  });

  const conflictsOf = (merge: MergeTreeResult) =>
    merge.status === "clean" ? [] : merge.conflicts.map(({ path }) => path);
  const mergeOf = (ours: string, theirs = "") =>
    workspace.mergeTree(ours, theirs, { wholeFile: isWholeFile });
  /** Merges a proposal as the page does, and names what conflicts. */
  const merges = async (name: string) => {
    const merge = await mergeOf(main, commits[name]);
    if (merge.status !== "clean") return conflictsOf(merge);
    const moved = await workspace.commitMerge({
      ...{ ref: "main", expectedParent: main, mergeParent: merge.theirs, merge },
      ...{ author: AUTHOR, message: name },
    });
    if (moved.status !== "committed") throw new Error(moved.status);
    main = moved.commit;
    return [];
  };
  /** One commit of the Expert's onto `main`. */
  const commit = async (files: Readonly<Record<string, string>>, message: string) => {
    const moved = await workspace.commit({
      ...{ ref: "main", expectedParent: main, author: AUTHOR, message },
      changes: { upsert: new Map(Object.entries(files)), delete: [] },
    });
    if (moved.status !== "committed") throw new Error(moved.status);
    main = moved.commit;
  };

  test("the Expert merges #1 and promotes its tool", async () => {
    expect(await merges("first")).toEqual([]);
    const files = await workspace.readFiles(main);
    const local = "element:vertrieb.angebotskalkulation";
    await commit(await changed(files, [{ op: "promoteLocal", local }]), "promoted");
    // "**No conflicts**", says the tour of the data flow, which it then declines.
    expect(conflictsOf(await mergeOf(main, commits.flow))).toEqual([]);
  });

  test("then #2 and the roles proposal, here with both of the changes it may have", async () => {
    expect(await merges("second")).toEqual([]);
    expect(await merges("roles")).toEqual([]);
    // The tour says so of the key user's tool, which names the same role.
    expect(conflictsOf(await mergeOf(main, commits.tool))).toEqual([VERTRIEB]);
    const { people = "", system = "" } = commits;
    expect(conflictsOf(await mergeOf(people, commits.tool))).toEqual([VERTRIEB]);
    expect(conflictsOf(await mergeOf(system, commits.tool))).toEqual([VERTRIEB]);
  });

  test("the scenario is updated from main without a conflict, also after a change in the editor", async () => {
    const path = "catalog/systems.c4v";
    const text = (await workspace.readFiles(main)).get(path) ?? "";
    const next = text.replace(/(system crm "CRM" \{\n {2}description ")/, "$1Tour: ");
    expect(next).not.toBe(text);
    await commit({ [path]: next }, "editor");
    const { scenario = "" } = commits;
    const merge = await mergeOf(scenario, main);
    expect(conflictsOf(merge)).toEqual([]);
    // Nor does the update bring an error, which would refuse it as well.
    const moved = await workspace.commitMerge({
      ...{ ref: "scenario/soll-2027", expectedParent: scenario, mergeParent: main, merge },
      ...{ author: AUTHOR, message: "update" },
    });
    if (moved.status !== "committed") throw new Error(moved.status);
    const { diagnostics } = await compile(await workspace.readFiles(moved.commit));
    expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  });

  test("the tour speaks of these steps, and names no other role or system for them", async () => {
    const text = (await read(tour)).replace(/\s+/g, " ");
    for (const sentence of SENTENCES[language]) expect(text).toContain(sentence);
  });
});
