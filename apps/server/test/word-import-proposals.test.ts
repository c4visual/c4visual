import { execFileSync } from "node:child_process";
import {
  DocumentSearchResponse,
  MergeImportProposalsResponse,
  type ProposalListItem,
  ProposalsResponse,
  ProposedDocumentsResponse,
  REPEAT_HEADER,
  SaveWordImportResponse,
  WordImport,
  WordImportFileText,
  WordImportProposalsResponse,
  type WordImportRow,
} from "@c4visual/api-contract";
import { eq, sql } from "drizzle-orm";
import { describe, expect, test, vi } from "vitest";
import {
  auditEvents,
  pictures,
  proposalChangeSummaries,
  wordImportFiles,
  wordImports,
} from "../src/db/schema.ts";
import { openDocuments } from "../src/proposals/proposed-documents.ts";
import { insertEvent, updateProposal } from "../src/proposals/store.ts";
import { useSeededRepository, writeCommits } from "./git-seed.ts";
import { useHeldApprovals } from "./held-approvals.ts";
import { sessionFor, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// The files of a Word import become change proposals (#564, ADR-0049, ADR-0023 update 2026-12-27): which file goes into
// which proposal, under which id and file name, what a refused one does to the others, and that the proposals of
// one import merge in any order, alone and several in one go.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
// Several cases compare a proposal before and after: who approves it would be filled in between.
useHeldApprovals();
const startServer = useTestServer({ warm: true, compiles: true });

const LAGER = "departments/lager/lager.c4v";
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v":
    'system erp "ERP" {\n  category erp\n  module lager_modul "Lager"\n  module einkauf_modul "Einkauf"\n}\n\nsystem lvs "LVS" {\n  category wms\n}\n',
  "departments/lager/Anleitungen/scan.md": "# Scannen\n",
  "departments/lager/Anleitungen/lose.md": "Kein Dokument nennt diese Datei.\n",
  [LAGER]: `department lager "Lager" {
  role lagerist "Lagerist/in"

  process annehmen "Ware annehmen" {
    step scannen "Scannen" { role lagerist }
  }

  document scan "Ware scannen" {
    kind work_instruction
    file "Anleitungen/scan.md"
    describes annehmen step "scannen"
  }

  document regeln "Regeln" {
    kind work_instruction
    url "https://dms.example/7"
  }

  process versenden "Ware versenden" {
    step packen "Packen" { role lagerist }
  }
}
`,
  "departments/zoll/zoll.c4v":
    'department zoll "Zoll" {\n  role zoellner "Zoll"\n\n  process verzollen "Verzollen" {\n  }\n}\n',
};
/** Declarations without a line between them, a text that is missing, and a name Windows reserves. */
const CLOSE: Readonly<Record<string, string>> = {
  "catalog/systems.c4v":
    'system erp "ERP" { category erp }\nsystem lvs "LVS" {\n  category wms\n}\nsystem mes "MES" { category mes }',
  "departments/con/con.c4v":
    'department con "Controlling" {\n  process planen "Planen" {\n  }\n}\n',
  "departments/win/win.c4v":
    'department win "Win" {\r\n  process w1 "W1" {\r\n  }\r\n\r\n  process w2 "W2" {\r\n  }\r\n}\r\n',
  "departments/eins/eins.c4v": `department eins "Eins" {
  process e1 "E1" {
  }
  document x "X" { kind work_instruction url "https://dms.example/1" describes e1 }
  document y "Y" { kind work_instruction url "https://dms.example/2" describes e2 }
  process e2 "E2" {
  }

  process e3 "E3" {
  }

  document alt "Alt" {
    kind work_instruction
    file "anleitungen/etikett.md"
    describes e3
  }
}
`,
};
const LONG_NAME = "Goods receipt with weighing, labelling and booking into the warehouse, "
  .repeat(3)
  .trim();
/** A company that writes in English, without a folder for texts yet. */
const english = useSeededRepository([
  {
    ref: "main",
    parent: null,
    files: {
      "c4visual.json": '{ "dslVersion": "0", "defaultLocale": "en" }\n',
      "catalog/organization.c4v": 'company muster "Sample Ltd" {\n}\n',
      "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
      [LAGER]: `department lager "Warehouse" {\n  process annehmen "${LONG_NAME}" {\n  }\n}\n`,
    },
  },
]);
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    { ref: "scenario/umbau", parent: 0, files: { "catalog/extra.c4v": "// Umbau\n" } },
    { ref: "scenario/eng", parent: 0, files: CLOSE },
  ],
  { answerRepeats: true, followRefs: true },
);

const PICTURE = {
  hash: "a".repeat(64),
  address: "",
  type: "image/png",
  width: 1,
  height: 1,
  content: new Uint8Array([1, 2, 3]),
} as const;

type Session = Awaited<ReturnType<typeof sessionFor>>;

async function setup(
  options: { stepsBudgetMs?: number; uploadBytes?: number; of?: typeof seeded } = {},
) {
  const { commits, copy } = (options.of ?? seeded)();
  const { repoPath, workspace } = await copy();
  const server = await startServer({
    config: {
      repoPath,
      ...(options.uploadBytes === undefined
        ? {}
        : { upload: { maxBytes: options.uploadBytes, maxFiles: 50 } }),
    },
    deps: {
      workspace,
      // A "Word file" here is its Markdown: reading real ones is tested in word-imports.test.ts.
      readWord: async (data) => {
        const markdown = new TextDecoder().decode(data);
        return { markdown, lost: [], pictures: markdown.includes(PICTURE.hash) ? [PICTURE] : [] };
      },
      ...(options.stepsBudgetMs === undefined ? {} : { stepsBudgetMs: options.stepsBudgetMs }),
    },
  });
  const keyuser = await sessionFor(server, [{ role: "keyuser", department: "lager" }]);
  const expert = await sessionFor(server, [{ role: "expert" }]);
  const call = async (
    { cookie }: Session,
    method: "GET" | "POST" | "DELETE",
    url: string,
    payload?: object,
  ) => {
    const response = await server.app.inject({
      method,
      url: `/api/v1${url}`,
      headers: { cookie },
      ...(payload === undefined ? {} : { payload }),
    });
    return { status: response.statusCode, body: response.body === "" ? null : response.json() };
  };
  /** Opens an import with files of these texts; answers its id and the files' ids. */
  const bringIn = async (who: Session, texts: Readonly<Record<string, string>>) => {
    const { id } = WordImport.parse((await call(who, "POST", "/word-imports")).body);
    const files: Record<string, string> = {};
    for (const [name, text] of Object.entries(texts)) {
      const answer = await call(who, "POST", `/word-imports/${id}/files`, {
        name: `${name}.docx`,
        data: Buffer.from(text).toString("base64"),
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      files[name] = WordImportFileText.parse(answer.body).id;
    }
    return { id, files };
  };
  const save = async (
    who: Session,
    id: string,
    files: readonly WordImportRow[],
    target = "main",
  ) => {
    const answer = await call(who, "POST", `/word-imports/${id}/proposals`, {
      target,
      base: commits[["main", "scenario/umbau", "scenario/eng"].indexOf(target)],
      locale: "de",
      files,
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return SaveWordImportResponse.parse(answer.body);
  };
  const list = async (who: Session, query: string) =>
    ProposalsResponse.parse((await call(who, "GET", `/proposals?${query}`)).body);
  const mergeAll = async (who: Session, wordImport: string, items: readonly ProposalListItem[]) => {
    const answer = await call(who, "POST", "/proposals/merge-import", {
      import: wordImport,
      proposals: items.map(({ number, head }) => ({ number, expectedHead: head })),
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    return MergeImportProposalsResponse.parse(answer.body);
  };
  const read = async (path: string, ref = "main") => {
    const at = (await workspace.resolve(ref)) as string;
    return (await workspace.readFile(at, path))?.toString() ?? null;
  };
  return { server, workspace, commits, keyuser, expert, call, bringIn, save, list, mergeAll, read };
}

const instruction = (
  file: string | undefined,
  name: string,
  more: Partial<Extract<WordImportRow, { name: string }>> = {},
): WordImportRow => ({
  file: file as string,
  name,
  kind: "work_instruction",
  department: "org:lager",
  ...more,
});

const lager = { process: "process:annehmen", step: "scannen" } as const;
const ANLEITUNGEN = "departments/lager/Anleitungen";

describe("the proposals of an import", () => {
  const ORDERS = [
    ["the first one first", 1],
    ["the last one first", -1],
  ] as const;

  /** Saves the files, checks the proposals (title and files), and merges them all in the order. */
  async function savedAndMerged(
    order: 1 | -1,
    texts: Readonly<Record<string, string>>,
    rowsOf: (files: Record<string, string>) => WordImportRow[],
    expected: (files: Record<string, string>) => [string, (string | undefined)[]][],
  ) {
    const s = await setup();
    const { id, files } = await s.bringIn(s.expert, texts);
    const saved = await s.save(s.expert, id, rowsOf(files));
    expect(saved).toMatchObject({ unchanged: [], refused: [], waiting: [] });
    expect(saved.proposals.map(({ title, files: of }) => [title, of])).toEqual(expected(files));
    // Nothing is on main yet, and nothing is left of the import.
    expect(await s.workspace.resolve("main")).toBe(s.commits[0]);
    expect(await s.server.db.$count(wordImports)).toBe(0);
    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect(proposals.every((item) => item.documentsOnly && item.import === id)).toBe(true);
    const merged = await s.mergeAll(
      s.expert,
      id,
      [...proposals].sort((x, y) => order * (x.number - y.number)),
    );
    expect(merged).toMatchObject({ refused: [], waiting: [] });
    expect(merged.merged).toHaveLength(saved.proposals.length);
    return s;
  }

  test.each(ORDERS)("one per process and one for the department, merged %s", async (_, order) => {
    const s = await savedAndMerged(
      order,
      { a: "# A\n", b: "# B\n", c: "# C\n", d: "# D\n" },
      (files) => [
        instruction(files.a, "Annahme prüfen", lager),
        instruction(files.b, "Paket packen", { process: "process:versenden" }),
        instruction(files.c, "Annahme testen", { ...lager, kind: "test_case" }),
        instruction(files.d, "Hausordnung"),
      ],
      (files) => [
        ["Dokumente zum Prozess „Ware annehmen“", [files.a, files.c]],
        ["Dokumente zum Prozess „Ware versenden“", [files.b]],
        ["Dokumente der Abteilung „Lager“", [files.d]],
      ],
    );
    const names = [...((await s.read(LAGER)) ?? "").matchAll(/^ {2}(?:process|document) (\w+)/gm)];
    expect(names.map((match) => match[1])).toEqual([
      "hausordnung",
      "annehmen",
      "annahme_pruefen",
      "annahme_testen",
      "scan",
      "regeln",
      "versenden",
      "paket_packen",
    ]);
    // The folder keeps the letter case it has; Windows knows only one of the two.
    expect(await s.read(`${ANLEITUNGEN}/annahme-pruefen.md`)).toBe("# A\n");
    expect(await s.read("departments/lager/testfaelle/annahme-testen.md")).toBe("# C\n");
  });

  test("the same request again, as a browser sends it when the connection breaks, saves and merges once (#979)", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.expert, { a: "# A\n", b: "# B\n" });
    let ids = 0;
    const thrice = async (url: string, payload: object) => {
      const key = `00000000-0000-4000-8000-${String(++ids).padStart(12, "0")}`;
      const send = async () => {
        const headers = { cookie: s.expert.cookie, [REPEAT_HEADER]: key };
        const answer = await s.server.app.inject({
          ...{ method: "POST", url: `/api/v1${url}`, headers, payload },
        });
        return { status: answer.statusCode, body: answer.json() };
      };
      const all = [...(await Promise.all([send(), send()])), await send()];
      expect(all[0]?.status, JSON.stringify(all[0]?.body)).toBe(200);
      expect(all[1]).toEqual(all[0]);
      // Without the memory the import is gone by now.
      expect(all[2]).toEqual(all[0]);
      return all[0]?.body;
    };
    const saved = await thrice(`/word-imports/${id}/proposals`, {
      ...{ target: "main", base: s.commits[0], locale: "de" },
      files: [
        instruction(files.a, "Annahme prüfen", lager),
        instruction(files.b, "Paket packen", { process: "process:versenden" }),
      ],
    });
    expect(saved.proposals).toHaveLength(2);
    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect(proposals).toHaveLength(2);
    const merged = await thrice("/proposals/merge-import", {
      import: id,
      proposals: proposals.map(({ number, head }) => ({ number, expectedHead: head })),
    });
    expect(merged).toMatchObject({ refused: [], waiting: [] });
    expect(merged.merged).toHaveLength(2);
  });

  test.each(ORDERS)(
    "one per system with its modules and one for all, merged %s",
    async (_, order) => {
      const guide = { kind: "system_guide", department: undefined } as const;
      const s = await savedAndMerged(
        order,
        { e: "# E\n", f: "# F\n", g: "# G\n", h: "# H\n" },
        (files) => [
          // Both modules stand in one declaration: two proposals would write to the same place.
          instruction(files.e, "Lager einrichten", { ...guide, system: "element:erp.lager_modul" }),
          instruction(files.f, "Einkauf einrichten", {
            ...guide,
            system: "element:erp.einkauf_modul",
          }),
          instruction(files.g, "LVS neu starten", { ...guide, system: "element:lvs" }),
          instruction(files.h, "Anmelden", guide),
        ],
        (files) => [
          ["Dokumente zum System „ERP“", [files.e, files.f]],
          ["Dokumente zum System „LVS“", [files.g]],
          ["Dokumente zu den Systemen", [files.h]],
        ],
      );
      expect(await s.read("catalog/anleitungen/lager-einrichten.md")).toBe("# E\n");
      expect(await s.read("catalog/systems.c4v")).toContain("describes erp.lager_modul\n");
    },
  );

  test("two files of the same name get two ids, also beside an earlier import still open", async () => {
    const s = await setup();
    const rows = (files: Record<string, string>) => [
      instruction(files.eins, "Etikett drucken", { process: "process:annehmen" }),
      instruction(files.zwei, "Etikett drucken", { process: "process:versenden" }),
      // An existing file without a document, and a name Windows reserves.
      instruction(files.drei, "Lose", { process: "process:versenden" }),
      instruction(files.vier, "Aux", { process: "process:versenden" }),
    ];
    const texts = { eins: "1\n", zwei: "2\n", drei: "3\n", vier: "4\n" };
    const first = await s.bringIn(s.keyuser, texts);
    expect((await s.save(s.keyuser, first.id, rows(first.files))).refused).toEqual([]);
    const second = await s.bringIn(s.keyuser, texts);
    expect((await s.save(s.keyuser, second.id, rows(second.files))).refused).toEqual([]);

    const { body } = await s.call(s.keyuser, "GET", "/proposed-documents?target=main");
    const { documents } = ProposedDocumentsResponse.parse(body);
    expect(documents.map(({ document, name }) => [document, name]).sort()).toEqual([
      ["document:lager.aux_2", "Aux"],
      ["document:lager.aux_3", "Aux"],
      ["document:lager.etikett_drucken", "Etikett drucken"],
      ["document:lager.etikett_drucken_2", "Etikett drucken"],
      ["document:lager.etikett_drucken_3", "Etikett drucken"],
      ["document:lager.etikett_drucken_4", "Etikett drucken"],
      ["document:lager.lose_2", "Lose"],
      ["document:lager.lose_3", "Lose"],
    ]);
    expect(new Set(documents.map(({ proposal }) => proposal)).size).toBe(4);
    // Another version has none of them.
    expect(
      (await s.call(s.keyuser, "GET", "/proposed-documents?target=scenario/umbau")).body,
    ).toEqual({ documents: [] });
    const { proposals } = await s.list(s.expert, `import=${first.id}`);
    expect((await s.mergeAll(s.expert, first.id, proposals)).refused).toEqual([]);
    expect(await s.read(`${ANLEITUNGEN}/etikett-drucken.md`)).toBe("1\n");
    expect(await s.read(`${ANLEITUNGEN}/etikett-drucken-2.md`)).toBe("2\n");
    expect(await s.read(`${ANLEITUNGEN}/lose.md`)).toContain("Kein Dokument");
  });

  test("what open proposals do to documents, by the ids the planner gave (#635)", async () => {
    const s = await setup();
    const propose = async (operations: readonly object[]) => {
      const answer = await s.call(s.expert, "POST", "/proposals", {
        source: "operations",
        target: "main",
        base: s.commits[0],
        title: "Dokumente",
        operations,
        requestId: crypto.randomUUID(),
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      return answer.body.number as number;
    };
    const add = (name: string, more: object = {}) => ({
      op: "addDocument",
      department: "org:lager",
      name,
      kind: "work_instruction",
      url: "https://dms.example/8",
      ...more,
    });
    // „Regeln“ is there already, so the planner numbers the two; the third one names its id.
    const added = await propose([add("Regeln"), add("Regeln"), add("Neu", { id: "eigene" })]);
    const branch = await s.read(LAGER, `proposal/${added}`);
    const ids = [...(branch ?? "").matchAll(/document (\w+)/g)].map((match) => match[1]);
    expect(ids.sort()).toEqual(["eigene", "regeln", "regeln_2", "regeln_3", "scan"]);
    const renamed = await propose([
      { op: "renameDocument", document: "document:lager.scan", name: "Scannen" },
    ]);
    const removed = await propose([{ op: "removeDocument", document: "document:lager.regeln" }]);
    const withdrawn = await propose([add("Zurückgezogen")]);
    const closed = await s.call(s.expert, "POST", `/proposals/${withdrawn}/withdraw`);
    expect(closed.status, JSON.stringify(closed.body)).toBeLessThan(300);
    const documents = async () => {
      const { body } = await s.call(s.keyuser, "GET", "/proposed-documents?target=main");
      return ProposedDocumentsResponse.parse(body).documents;
    };
    const expected = [
      { proposal: added, document: "document:lager.regeln_2", name: "Regeln" },
      { proposal: added, document: "document:lager.regeln_3", name: "Regeln" },
      { proposal: added, document: "document:lager.eigene", name: "Neu" },
      { proposal: renamed, document: "document:lager.scan", name: "Scannen" },
      { proposal: removed, document: "document:lager.regeln" },
    ];
    expect(await documents()).toEqual(expected);
    // main gets a document of that id meanwhile: what the proposal holds stays what it is.
    await onMain(s, LAGER, (text) => text.replace("document scan", "document regeln_2"));
    expect(await documents()).toEqual(expected);
    // A base that is gone or cannot be compiled now costs the number, never the list.
    const failing = { resolve: async (ref: string) => ref, compiledAside: vi.fn() };
    failing.compiledAside.mockRejectedValue(new Error("overloaded"));
    const gone = { ...failing, resolve: async () => null };
    for (const models of [failing, gone]) {
      const found = await openDocuments({ db: s.server.db, models }, "main");
      expect(found.map(({ document }) => document)).toEqual([
        "document:lager.regeln",
        "document:lager.regeln_2",
        ...expected.slice(2).map(({ document }) => document),
      ]);
    }
    // One read for the base, though two documents have no id.
    expect(failing.compiledAside).toHaveBeenCalledTimes(1);
  });

  test("two people who save the same name at once get two ids and two files", async () => {
    const s = await setup();
    const other = await sessionFor(s.server, [{ role: "keyuser", department: "lager" }]);
    const saves = await Promise.all(
      [s.keyuser, other].map(async (who, index) => {
        const { id, files } = await s.bringIn(who, { a: `Text ${index}\n` });
        return () => s.save(who, id, [instruction(files.a, "Ware prüfen")]);
      }),
    );
    const answers = await Promise.all(saves.map((save) => save()));
    expect(answers.flatMap(({ refused }) => refused)).toEqual([]);
    const numbers = answers.flatMap(({ proposals }) => proposals.map(({ number }) => number));
    const texts = await Promise.all(
      numbers.flatMap((number) =>
        ["ware-pruefen.md", "ware-pruefen-2.md"].map((file) =>
          s.read(`${ANLEITUNGEN}/${file}`, `refs/heads/proposal/${number}`),
        ),
      ),
    );
    // One file in each proposal, and not the same one.
    expect(texts.filter((text) => text !== null).sort()).toEqual(["Text 0\n", "Text 1\n"]);
    expect([texts[0] === null, texts[1] === null]).toEqual([texts[2] !== null, texts[3] !== null]);
  });

  test("in English: the folders, the titles, and a title that would be too long", async () => {
    const s = await setup({ of: english });
    const { id, files } = await s.bringIn(s.expert, { a: "a\n", b: "b\n", c: "c\n" });
    const answer = await s.call(s.expert, "POST", `/word-imports/${id}/proposals`, {
      target: "main",
      base: s.commits[0],
      locale: "en",
      files: [
        instruction(files.a, "Weighing", { process: "process:annehmen" }),
        instruction(files.b, "Try it", { process: "process:annehmen", kind: "test_case" }),
        { file: files.c, name: "Printers", kind: "system_guide", system: "element:erp" },
      ],
    });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    const { proposals } = SaveWordImportResponse.parse(answer.body);
    expect(proposals).toHaveLength(2);
    const [process, system] = proposals as [(typeof proposals)[0], (typeof proposals)[0]];
    expect(process.title.length).toBeLessThanOrEqual(120);
    expect(process.title).toMatch(/Goods receipt with weighing.*…/);
    const at = (path: string, { number }: { readonly number: number }) =>
      s.read(path, `refs/heads/proposal/${number}`);
    expect(await at("departments/lager/instructions/weighing.md", process)).toBe("a\n");
    expect(await at("departments/lager/test-cases/try-it.md", process)).toBe("b\n");
    expect(await at("catalog/guides/printers.md", system)).toBe("c\n");
  });

  test("a proposal made of files says which documents it changes, too, until its target or somebody closes it", async () => {
    const s = await setup();
    const propose = async (changes: object, title = "Text") => {
      const answer = await s.call(s.expert, "POST", "/proposals", {
        title,
        target: "main",
        baseCommit: s.commits[0],
        changes: { delete: [], ...changes },
        origin: "editor",
      });
      expect(answer.status, JSON.stringify(answer.body)).toBe(201);
      return answer.body.number as number;
    };
    // The most common one: a text saved in the editor.
    const text = await propose({
      upsert: [{ path: "departments/lager/Anleitungen/scan.md", content: "# Anders scannen\n" }],
    });
    const file = (await s.workspace.readFile("main", LAGER)) as string;
    const declared = await propose({
      upsert: [
        {
          path: LAGER,
          content: file.replace(
            "document scan",
            'document neu "Neue Anleitung" {\n    kind work_instruction\n    file "neu.md"\n  }\n  document scan',
          ),
        },
        { path: LAGER.replace("lager.c4v", "neu.md"), content: "# Neu\n" },
      ],
    });
    // Nothing about a document.
    await propose({ upsert: [{ path: "catalog/neu.c4v", content: 'system neu "Neu" {\n}\n' }] });
    const found = async () => {
      const { body } = await s.call(s.keyuser, "GET", "/proposed-documents?target=main");
      return ProposedDocumentsResponse.parse(body).documents;
    };
    expect(await found()).toEqual([
      { proposal: text, document: "document:lager.scan" },
      { proposal: declared, document: "document:lager.neu", name: "Neue Anleitung" },
    ]);
    // The import chooses its ids and file names without them, as ever (ADR-0023).
    expect(await openDocuments({ db: s.server.db, models: s.server.app.models }, "main")).toEqual(
      [],
    );
    // A summary of an older head says nothing about the proposal as it is.
    await s.server.db
      .update(proposalChangeSummaries)
      .set({ commit: s.commits[0] as string })
      .where(eq(proposalChangeSummaries.number, declared));
    expect((await found()).map(({ proposal }) => proposal)).toEqual([text]);
    const closed = await s.call(s.expert, "POST", `/proposals/${text}/withdraw`);
    expect(closed.status, JSON.stringify(closed.body)).toBeLessThan(300);
    expect(await found()).toEqual([]);
  });

  test("the search finds the texts in their proposals, and on main once they are merged together (#566)", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.expert, {
      a: "# A\n\nDen Transportschaden fotografieren.\n",
      b: "# B\n\nDas Trockenmittel beilegen.\n",
    });
    await s.save(s.expert, id, [
      instruction(files.a, "Annahme prüfen", lager),
      instruction(files.b, "Paket packen", { process: "process:versenden" }),
    ]);
    const found = async (query: string, ref = "main") => {
      const url = `/refs/${encodeURIComponent(ref)}/documents/search`;
      const answer = await s.call(s.keyuser, "POST", url, { query });
      return DocumentSearchResponse.parse(answer.body).hits.map(({ document }) => document);
    };
    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect(proposals).toHaveLength(2);
    // Main is searched before the merge, so its index is there already when the texts come.
    expect(await found("Transportschaden")).toEqual([]);
    const proposed = await Promise.all(
      proposals.map(({ number }) => found("Trockenmittel", `proposal/${number}`)),
    );
    expect(proposed.flat()).toEqual(["document:lager.paket_packen"]);
    expect((await s.mergeAll(s.expert, id, proposals)).merged).toHaveLength(2);
    expect(await found("Transportschaden")).toEqual(["document:lager.annahme_pruefen"]);
    expect(await found("Trockenmittel")).toEqual(["document:lager.paket_packen"]);
  });

  test("a scenario takes an import and main stays as it is", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, { a: "# A\n" });
    const saved = await s.save(
      s.keyuser,
      id,
      [instruction(files.a, "Neu", { process: "process:versenden" })],
      "scenario/umbau",
    );
    expect(saved.proposals).toHaveLength(1);
    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect(proposals.map(({ target }) => target)).toEqual(["scenario/umbau"]);
    expect((await s.mergeAll(s.expert, id, proposals)).merged).toHaveLength(1);
    expect(await s.read(`${ANLEITUNGEN}/neu.md`, "scenario/umbau")).toBe("# A\n");
    expect(await s.workspace.resolve("main")).toBe(s.commits[0]);
  });

  test("a file replaces a document's text; the same text is no proposal", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, {
      same: "# Scannen\r\n",
      url: "# Regeln\n",
    });
    const saved = await s.save(s.keyuser, id, [
      { file: files.same as string, replace: "document:lager.scan" },
      { file: files.url as string, replace: "document:lager.regeln" },
    ]);
    expect(saved).toMatchObject({ unchanged: [files.same], refused: [], waiting: [] });
    // It lay in another system; now it has a text here.
    expect(saved.proposals.map(({ title }) => title)).toEqual(["Dokumente der Abteilung „Lager“"]);

    const next = await s.bringIn(s.keyuser, { neu: "# Scannen, neu\n" });
    const replaced = await s.save(s.keyuser, next.id, [
      { file: next.files.neu as string, replace: "document:lager.scan" },
    ]);
    expect(replaced.proposals.map(({ title }) => title)).toEqual([
      "Dokumente zum Prozess „Ware annehmen“",
    ]);
    const { body } = await s.call(s.keyuser, "GET", "/proposed-documents?target=main");
    expect(ProposedDocumentsResponse.parse(body).documents).toEqual([
      {
        proposal: saved.proposals[0]?.number,
        document: "document:lager.regeln",
        file: `${ANLEITUNGEN}/regeln.md`,
      },
      {
        proposal: replaced.proposals[0]?.number,
        document: "document:lager.scan",
        file: `${ANLEITUNGEN}/scan.md`,
      },
    ]);
    for (const wordImport of [id, next.id]) {
      const { proposals } = await s.list(s.expert, `import=${wordImport}`);
      expect((await s.mergeAll(s.expert, wordImport, proposals)).refused).toEqual([]);
    }
    expect(await s.read(`${ANLEITUNGEN}/scan.md`)).toBe("# Scannen, neu\n");
    expect(await s.read(`${ANLEITUNGEN}/regeln.md`)).toBe("# Regeln\n");
    expect(await s.read(LAGER)).not.toContain("url ");
  });

  test("what is refused stays in the import with its reason, and the rest goes on", async () => {
    const s = await setup({ uploadBytes: 2000 });
    const { id, files } = await s.bringIn(s.keyuser, {
      fremd: "# Fremd\n",
      gut: "# Gut\n",
      lang: `${"x".repeat(1900)}\n`,
      schritt: "# Schritt\n",
      system: "# System\n",
    });
    const rows = [
      instruction(files.fremd, "Fremd", {
        department: "org:zoll",
        process: "process:verzollen",
      }),
      instruction(files.system, "System", { kind: "system_guide", department: undefined }),
      instruction(files.schritt, "Schritt", { process: "process:annehmen", step: "weg" }),
      // With the file it is declared in it is over the limit of one change.
      instruction(files.lang, "Lang"),
      instruction(files.gut, "Gut", { process: "process:versenden" }),
    ];
    const saved = await s.save(s.keyuser, id, rows);
    expect(saved.proposals.map(({ files: of }) => of)).toEqual([[files.gut]]);
    expect(saved.refused.map(({ files: of, error }) => [of, error.code])).toEqual([
      [[files.fremd], "forbidden"],
      [[files.system], "forbidden"],
      [[files.schritt], "invalid_edit"],
      [[files.lang], "payload_too_large"],
    ]);
    const left = WordImport.parse((await s.call(s.keyuser, "GET", `/word-imports/${id}`)).body);
    expect(left.files.map(({ name }) => name)).toEqual([
      "fremd.docx",
      "lang.docx",
      "schritt.docx",
      "system.docx",
    ]);
    // Corrected, they go as well: one to its own process, one to the process that has its proposal already.
    const again = await s.save(s.keyuser, id, [
      instruction(files.schritt, "Schritt", { process: "process:annehmen", step: "scannen" }),
      instruction(files.fremd, "Doch hier", { process: "process:versenden" }),
    ]);
    expect(again.refused).toEqual([]);
    expect(again.proposals.map(({ number }) => number)).toEqual([
      expect.any(Number),
      saved.proposals[0]?.number,
    ]);
    const { proposals: open } = await s.list(s.expert, `import=${id}`);
    expect(open.map(({ documentsOnly }) => documentsOnly)).toEqual([true, true]);
    expect((await s.mergeAll(s.expert, id, open)).refused).toEqual([]);
    expect(await s.read(LAGER)).toContain("document doch_hier");
    for (const file of [files.lang, files.system])
      expect((await s.call(s.keyuser, "DELETE", `/word-imports/${id}/files/${file}`)).status).toBe(
        204,
      );
    const [row] = await s.server.db.select().from(wordImports).where(eq(wordImports.id, id));
    expect(row?.bytes).toBe(0);
  });

  test("a request works for a limited time; what waits is sent again", async () => {
    const s = await setup({ stepsBudgetMs: 0 });
    const { id, files } = await s.bringIn(s.expert, { a: "a\n", b: "b\n", c: "c\n" });
    let rows = [
      instruction(files.a, "A", { process: "process:annehmen" }),
      instruction(files.b, "B", { process: "process:versenden" }),
      instruction(files.c, "C"),
    ];
    for (let left = 2; left >= 0; left--) {
      const saved = await s.save(s.expert, id, rows);
      expect(saved.proposals).toHaveLength(1);
      expect(saved.waiting).toHaveLength(left);
      rows = rows.filter(({ file }) => saved.waiting.includes(file));
    }
    let { proposals } = await s.list(s.expert, `import=${id}`);
    for (let left = 2; left >= 0; left--) {
      const answer = await s.mergeAll(s.expert, id, proposals);
      expect(answer.merged).toHaveLength(1);
      expect(answer.waiting).toHaveLength(left);
      proposals = proposals.filter(({ number }) => answer.waiting.includes(number));
    }
  });

  test("proposals that would write to neighbouring lines are one, so the rest merge in any order", async () => {
    const s = await setup();
    const eins = { department: "org:eins" } as const;
    const guide = { kind: "system_guide", department: undefined } as const;
    const { id, files } = await s.bringIn(s.expert, {
      x: "x\n",
      y: "y\n",
      neu: "neu\n",
      drei: "drei\n",
      lvs: "lvs\n",
      mes: "mes\n",
    });
    const saved = await s.save(
      s.expert,
      id,
      [
        // Their lines get a file in place of the address, and a new document goes between them.
        { file: files.x as string, replace: "document:eins.x" },
        { file: files.y as string, replace: "document:eins.y" },
        instruction(files.neu, "Neu", { ...eins, process: "process:e1" }),
        instruction(files.drei, "Drei", { ...eins, process: "process:e3" }),
        // The last line of the file has no line break.
        instruction(files.lvs, "LVS", { ...guide, system: "element:lvs" }),
        instruction(files.mes, "MES", { ...guide, system: "element:mes" }),
      ],
      "scenario/eng",
    );
    expect(saved.refused).toEqual([]);
    expect(saved.proposals.map(({ title, files: of }) => [title, of.length])).toEqual([
      ["Dokumente der Abteilung „Eins“", 3],
      ["Dokumente zum Prozess „E3“", 1],
      ["Dokumente zu den Systemen", 2],
    ]);
    const { proposals } = await s.list(s.expert, `import=${id}`);
    const merged = await s.mergeAll(s.expert, id, proposals);
    expect(merged.refused).toEqual([]);
    const text = await s.read("departments/eins/eins.c4v", "scenario/eng");
    expect(text).toContain('file "anleitungen/x.md"');
    expect(text).toContain('file "anleitungen/y.md"');
  });

  test("a file that was pushed with Windows line endings gets one proposal", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.expert, { a: "a\n", b: "b\n" });
    const win = { department: "org:win" } as const;
    const saved = await s.save(
      s.expert,
      id,
      [
        instruction(files.a, "A", { ...win, process: "process:w1" }),
        instruction(files.b, "B", { ...win, process: "process:w2" }),
      ],
      "scenario/eng",
    );
    expect(saved.proposals.map(({ files: of }) => of)).toEqual([[files.a, files.b]]);
  });

  test("a text that a document names and nobody has is not given to another one", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.expert, { neu: "neu\n", alt: "alt\n" });
    const saved = await s.save(
      s.expert,
      id,
      [
        instruction(files.neu, "Etikett", { department: "org:eins", process: "process:e2" }),
        { file: files.alt as string, replace: "document:eins.alt" },
      ],
      "scenario/eng",
    );
    expect(saved.proposals).toHaveLength(2);
    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect((await s.mergeAll(s.expert, id, proposals)).refused).toEqual([]);
    expect(await s.read("departments/eins/anleitungen/etikett.md", "scenario/eng")).toBe("alt\n");
    expect(await s.read("departments/eins/anleitungen/etikett-2.md", "scenario/eng")).toBe("neu\n");
  });

  test("a department whose folder Windows cannot have is refused at once, and so is one nobody knows", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.expert, { a: "a\n", b: "b\n", c: "c\n" });
    const saved = await s.save(
      s.expert,
      id,
      [
        instruction(files.a, "A", { department: "org:con", process: "process:planen" }),
        instruction(files.b, "B", { department: "org:aux" }),
        instruction(files.c, "C", { department: "org:eins" }),
      ],
      "scenario/eng",
    );
    expect(saved.refused.map(({ error }) => [error.code, error.details])).toEqual([
      ["invalid_changes", { reason: "unsafe-path", path: "departments/con/x.md" }],
      ["element_not_found", { element: "org:aux" }],
    ]);
    expect(saved.proposals).toHaveLength(1);
    // A Key-User of another department learns only that it is not theirs.
    const other = await s.bringIn(s.keyuser, { a: "a\n" });
    const theirs = await s.save(
      s.keyuser,
      other.id,
      [instruction(other.files.a, "A", { department: "org:con" })],
      "scenario/eng",
    );
    expect(theirs.refused.map(({ error }) => error.code)).toEqual(["forbidden"]);
  });

  test("a server that stopped after the proposal makes no second one", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, { a: "a\n", b: "b\n" });
    const rows = [instruction(files.a, "Einmal")];
    const [file] = await s.server.db.select().from(wordImportFiles);
    const [row] = await s.server.db.select().from(wordImports);
    const first = await s.save(s.keyuser, id, rows);
    // As if the file had not left the import yet.
    const { position: _, ...stored } = file as typeof wordImportFiles.$inferSelect;
    await s.server.db.insert(wordImportFiles).values(stored);
    // Now with another file for the same department.
    const second = await s.save(s.keyuser, id, [...rows, instruction(files.b, "Zweimal")]);
    expect(second.proposals.map(({ files: of }) => of)).toEqual([[files.a], [files.b]]);
    expect(second.proposals[0]).toEqual(first.proposals[0]);
    // It joined the department's proposal, where its place is.
    expect((await s.list(s.expert, "")).totals.open).toBe(1);
    expect(await s.server.db.$count(wordImports)).toBe(0);

    // For another version it is not proposed yet.
    await s.server.db.insert(wordImports).values(row as typeof wordImports.$inferInsert);
    await s.server.db.insert(wordImportFiles).values(stored);
    const elsewhere = await s.save(s.keyuser, id, rows, "scenario/umbau");
    expect(elsewhere.proposals.map(({ number }) => number)).not.toContain(
      first.proposals[0]?.number,
    );
    const { proposals } = await s.list(s.expert, `import=${id}&target=scenario/umbau`);
    expect(proposals).toHaveLength(1);
  });

  /** Someone else's save on main: the file as `change` makes it. */
  async function onMain(
    s: Awaited<ReturnType<typeof setup>>,
    path: string,
    change: (text: string) => string,
    ref = "main",
  ) {
    const url = `/refs/${encodeURIComponent(ref)}/commits`;
    const committed = await s.call(s.expert, "POST", url, {
      expectedParent: await s.workspace.resolve(ref),
      origin: "editor",
      message: "Dazwischen",
      changes: { upsert: [{ path, content: change((await s.read(path, ref)) ?? "") }], delete: [] },
    });
    expect(committed.status, JSON.stringify(committed.body)).toBeLessThan(300);
  }

  test("a corrected file joins the proposal that replaces the same text (#603)", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, {
      scan: "# Scannen, falsch\n",
      regeln: "# Regeln, falsch\n",
      scan2: "# Scannen, richtig\n",
      regeln2: "# Regeln, richtig\n",
      scan3: "# Scannen, richtig\n",
      neu: "# Neu\n",
    });
    const replace = (scan: string, regeln: string): WordImportRow[] => [
      { file: files[scan] as string, replace: "document:lager.scan" },
      { file: files[regeln] as string, replace: "document:lager.regeln" },
    ];
    const first = await s.save(s.keyuser, id, replace("scan", "regeln"));
    expect(first.proposals).toHaveLength(2);
    const second = await s.save(s.keyuser, id, replace("scan2", "regeln2"));
    expect(second.refused).toEqual([]);
    const numbers = (answer: SaveWordImportResponse) => answer.proposals.map((one) => one.number);
    expect(numbers(second)).toEqual(numbers(first));
    // The proposal has this text already. A new document about the same process goes there too.
    const third = await s.save(s.keyuser, id, [
      { file: files.scan3 as string, replace: "document:lager.scan" },
      instruction(files.neu, "Neu", lager),
    ]);
    expect(third).toMatchObject({ unchanged: [files.scan3], refused: [] });
    expect(third.proposals).toEqual([{ ...first.proposals[0], files: [files.neu] }]);

    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect(proposals).toHaveLength(2);
    expect((await s.mergeAll(s.expert, id, proposals)).refused).toEqual([]);
    expect(await s.read(`${ANLEITUNGEN}/scan.md`)).toBe("# Scannen, richtig\n");
    // Its text lay in another system: the first file gave it one, and the second corrects that one.
    expect(await s.read(`${ANLEITUNGEN}/regeln.md`)).toBe("# Regeln, richtig\n");
    expect(await s.read(`${ANLEITUNGEN}/regeln-2.md`)).toBeNull();
  });

  test("a step that is newer than the open proposal: the proposal is brought up to date first (#603)", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, { a: "a\n", b: "b\n" });
    const first = await s.save(s.keyuser, id, [instruction(files.a, "Vorher", lager)]);
    await onMain(s, LAGER, WITH_STEP);
    const second = await s.save(s.keyuser, id, [
      instruction(files.b, "Wiegen", { process: "process:annehmen", step: "wiegen" }),
    ]);
    expect(second.refused).toEqual([]);
    expect(second.proposals).toEqual([{ ...first.proposals[0], files: [files.b] }]);
    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect(proposals).toMatchObject([{ documentsOnly: true, stale: false }]);
    expect((await s.mergeAll(s.expert, id, proposals)).refused).toEqual([]);
    expect(await s.read(LAGER)).toContain('describes annehmen step "wiegen"');
  });

  const WITH_STEP = (text: string) =>
    text.replace(
      'step scannen "Scannen" { role lagerist }',
      'step scannen "Scannen" { role lagerist }\n    step wiegen "Wiegen" { role lagerist }',
    );

  /** The import's open proposal: a new document at the process, and with `scan` its text too. Then main moves. */
  async function behind(files: Readonly<Record<string, string>>, change: "text" | "step" | "both") {
    const s = await setup();
    const brought = await s.bringIn(s.keyuser, { a: "a\n", ...files });
    const first = await s.save(s.keyuser, brought.id, [
      instruction(brought.files.a, "Vorher", lager),
      ...(files.scan === undefined
        ? []
        : [{ file: brought.files.scan as string, replace: "document:lager.scan" } as const]),
    ]);
    const number = first.proposals[0]?.number as number;
    if (change !== "step") await onMain(s, `${ANLEITUNGEN}/scan.md`, () => "# Von Hand\n");
    if (change !== "text") await onMain(s, LAGER, WITH_STEP);
    const state = async () => {
      const { proposals } = await s.list(s.expert, `import=${brought.id}`);
      return proposals.find((one) => one.number === number);
    };
    return { ...s, ...brought, number, state };
  }
  const atStep = (file: string | undefined, step: string) =>
    instruction(file, "Wiegen", { process: "process:annehmen", step });

  test("a proposal that cannot be brought up to date is named (#603)", async () => {
    const s = await behind({ scan: "# Aus Word\n", b: "b\n" }, "both");
    const before = await s.state();
    const second = await s.save(s.keyuser, s.id, [atStep(s.files.b, "wiegen")]);
    expect(second.proposals).toEqual([]);
    expect(second.refused).toEqual([
      {
        files: [s.files.b],
        error: expect.objectContaining({
          code: "merge_conflict",
          details: expect.objectContaining({ proposal: s.number }),
        }),
      },
    ]);
    // The file is still there, and the proposal is as it was.
    expect(await s.server.db.$count(wordImportFiles)).toBe(1);
    expect(await s.state()).toEqual(before);
  });

  test.each(["step", "both"] as const)(
    "a step that nobody has is no reason to touch the proposal, main moved: %s (#603)",
    async (change) => {
      const s = await behind({ scan: "# Aus Word\n", b: "b\n" }, change);
      const before = await s.state();
      const { refused } = await s.save(s.keyuser, s.id, [atStep(s.files.b, "nirgends")]);
      expect(refused.map(({ error }) => error.code)).toEqual(["invalid_edit"]);
      expect(await s.state()).toEqual(before);
    },
  );

  test("a missing step beside a text that main changed: the proposal stays as it is (#603)", async () => {
    const s = await behind({ b: "b\n", neu: "# Neu\n" }, "text");
    const before = await s.state();
    const { refused } = await s.save(s.keyuser, s.id, [
      atStep(s.files.b, "nirgends"),
      { file: s.files.neu as string, replace: "document:lager.scan" },
    ]);
    expect(refused.map(({ error }) => error.code)).toEqual(["invalid_edit"]);
    expect(await s.state()).toEqual(before);
  });

  test("a form changed something else of the document: its text is still compared with main (#603)", async () => {
    const s = await behind({ old: "# Scannen\n", b: "b\n" }, "text");
    const form = await s.call(s.keyuser, "POST", `/proposals/${s.number}/commits`, {
      source: "operations",
      expectedHead: (await s.state())?.head,
      operations: [{ op: "setDocumentField", document: "document:lager.scan", kind: "test_case" }],
    });
    expect(form.status, JSON.stringify(form.body)).toBeLessThan(300);
    const saved = await s.save(s.keyuser, s.id, [
      { file: s.files.old as string, replace: "document:lager.scan" },
    ]);
    expect(saved).toMatchObject({ unchanged: [], refused: [], proposals: [{ number: s.number }] });
    const { proposals } = await s.list(s.expert, `import=${s.id}`);
    expect((await s.mergeAll(s.expert, s.id, proposals)).refused).toEqual([]);
    expect(await s.read(`${ANLEITUNGEN}/scan.md`)).toBe("# Scannen\n");
  });

  test("two systems that share a proposal: later files find it, also when it is behind (#603)", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.expert, { a: "a\n", b: "b\n", c: "c\n", d: "d\n" });
    const guides = (lvs: string, mes: string) =>
      [
        [lvs, "element:lvs"],
        [mes, "element:mes"],
      ].map(([file, system]) =>
        instruction(files[file as string], `Anleitung ${file}`, {
          kind: "system_guide",
          department: undefined,
          system: system as "element:lvs",
        }),
      );
    const eng = "scenario/eng";
    const first = await s.save(s.expert, id, guides("a", "b"), eng);
    expect(first.proposals).toHaveLength(1);
    await onMain(
      s,
      "departments/zoll/zoll.c4v",
      (text) => text.replace('"Zoll" {', '"Zollamt" {'),
      eng,
    );
    const second = await s.save(s.expert, id, guides("c", "d"), eng);
    expect(second.proposals.map(({ number }) => number)).toEqual([first.proposals[0]?.number]);
  });

  test("a text that main changed meanwhile: compared with main, and the proposals still merge (#603)", async () => {
    // `old` is the text from before: on main it is a change again.
    const s = await behind({ old: "# Scannen\n", neu: "# Aus Word\n", b: "b\n" }, "text");
    const replace = (file: string | undefined): WordImportRow => ({
      file: file as string,
      replace: "document:lager.scan",
    });
    const alone = await s.save(s.keyuser, s.id, [replace(s.files.old)]);
    expect(alone).toMatchObject({ unchanged: [], refused: [] });
    // Nothing of it touches the first proposal, which is behind: it stays as it is.
    expect(alone.proposals.map(({ number }) => number)).not.toContain(s.number);
    const corrected = await s.save(s.keyuser, s.id, [replace(s.files.neu)]);
    expect(corrected.proposals.map(({ number }) => number)).toEqual([alone.proposals[0]?.number]);
    const { proposals } = await s.list(s.expert, `import=${s.id}`);
    expect((await s.mergeAll(s.expert, s.id, proposals)).refused).toEqual([]);
    expect(await s.read(`${ANLEITUNGEN}/scan.md`)).toBe("# Aus Word\n");
  });

  test("the same together with a new document that belongs into the proposal: it is updated first (#603)", async () => {
    const s = await behind({ old: "# Scannen\n", b: "b\n" }, "text");
    const saved = await s.save(s.keyuser, s.id, [
      instruction(s.files.b, "Danach", lager),
      { file: s.files.old as string, replace: "document:lager.scan" },
    ]);
    expect(saved).toMatchObject({ unchanged: [], refused: [], proposals: [{ number: s.number }] });
    const { proposals } = await s.list(s.expert, `import=${s.id}`);
    expect((await s.mergeAll(s.expert, s.id, proposals)).refused).toEqual([]);
    expect(await s.read(`${ANLEITUNGEN}/scan.md`)).toBe("# Scannen\n");
  });

  test("a document that is newer than the open proposal it belongs into (#603)", async () => {
    const s = await behind({ b: "b\n", hof: "# Hof, neu\n" }, "step");
    await onMain(s, `${ANLEITUNGEN}/hof.md`, () => "# Hof\n");
    await onMain(s, LAGER, (text) =>
      text.replace(
        "  document regeln",
        '  document hof "Hof" {\n    kind work_instruction\n    file "Anleitungen/hof.md"\n    describes annehmen\n  }\n\n  document regeln',
      ),
    );
    const saved = await s.save(s.keyuser, s.id, [
      instruction(s.files.b, "Danach", lager),
      { file: s.files.hof as string, replace: "document:lager.hof" },
    ]);
    expect(saved).toMatchObject({ unchanged: [], refused: [], proposals: [{ number: s.number }] });
    const { proposals } = await s.list(s.expert, `import=${s.id}`);
    expect((await s.mergeAll(s.expert, s.id, proposals)).refused).toEqual([]);
    expect(await s.read(`${ANLEITUNGEN}/hof.md`)).toBe("# Hof, neu\n");
  });

  test("a server that stopped after a file joined a proposal does not add it twice (#603)", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, { a: "a\n", b: "b\n", c: "c\n", d: "d\n" });
    const first = await s.save(s.keyuser, id, [instruction(files.a, "Eins")]);
    const stored = await s.server.db.select().from(wordImportFiles);
    const joined = await s.save(s.keyuser, id, [instruction(files.b, "Zwei")]);
    expect(joined.proposals).toEqual([{ ...first.proposals[0], files: [files.b] }]);
    // As if the file had not left the import yet.
    const { position: _, ...file } = stored.find((one) => one.id === files.b) as (typeof stored)[0];
    await s.server.db.insert(wordImportFiles).values(file);
    const again = await s.save(s.keyuser, id, [instruction(files.b, "Zwei")]);
    expect(again).toEqual(joined);

    // The branch moved, and nothing about it could be stored.
    await s.server.db.execute(
      sql.raw(`create function c4v_test_refuse() returns trigger language plpgsql as $$ begin
        raise exception 'refused'; end $$;`),
    );
    await s.server.db.execute(
      sql.raw(
        "create trigger c4v_test_refuse before insert on proposal_operations for each row execute function c4v_test_refuse()",
      ),
    );
    try {
      const failed = await s.save(s.keyuser, id, [instruction(files.c, "Drei")]);
      expect(failed.refused.map(({ files: of }) => of)).toEqual([[files.c]]);
    } finally {
      // The next test may get this database.
      await s.server.db.execute(sql.raw("drop function c4v_test_refuse cascade"));
    }
    const last = await s.save(s.keyuser, id, [
      instruction(files.c, "Drei"),
      instruction(files.d, "Vier"),
    ]);
    expect(last.proposals.map(({ files: of }) => of)).toEqual([[files.c], [files.d]]);

    const { proposals } = await s.list(s.expert, `import=${id}`);
    expect((await s.mergeAll(s.expert, id, proposals)).refused).toEqual([]);
    const names = [...((await s.read(LAGER)) ?? "").matchAll(/^ {2}document (\w+)/gm)];
    expect(names.map((match) => match[1]).sort()).toEqual([
      "drei",
      "eins",
      "regeln",
      "scan",
      "vier",
      "zwei",
    ]);
    // What the request was stays inside: the timeline does not show it.
    const { body } = await s.call(s.expert, "GET", `/proposals/${first.proposals[0]?.number}`);
    expect(JSON.stringify(body)).not.toContain(files.b);
  });

  test("the server names the files that became proposals, also when a fourth import took the place (#621)", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, { a: "a\n", b: "b\n", c: "c\n" });
    const held = async (who: Session, of = id) => {
      const answer = await s.call(who, "GET", `/word-imports/${of}/proposals`);
      expect(answer.status).toBe(200);
      return WordImportProposalsResponse.parse(answer.body).proposals;
    };
    expect(await held(s.keyuser)).toEqual([]);
    const saved = await s.save(s.keyuser, id, [
      instruction(files.a, "A"),
      instruction(files.b, "B", { department: "org:zoll" }),
    ]);
    expect(saved.refused.map(({ files: of }) => of)).toEqual([[files.b]]);
    expect(await held(s.keyuser)).toEqual(saved.proposals);
    // A file that joins the same proposal is named with it.
    await s.save(s.keyuser, id, [instruction(files.c, "C")]);
    const both = [{ ...saved.proposals[0], files: [files.a, files.c] }];
    expect(await held(s.keyuser)).toEqual(both);
    for (let count = 0; count < 3; count++) await s.call(s.keyuser, "POST", "/word-imports");
    expect((await s.call(s.keyuser, "GET", `/word-imports/${id}`)).status).toBe(404);
    // The refused file is in none.
    expect(await held(s.keyuser)).toEqual(both);
    expect(await held(s.expert)).toEqual([]);
    expect(await held(s.keyuser, files.a)).toEqual([]);
  });

  test("pictures reach the store only with a proposal that may be made", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, {
      a: `![](picture:${PICTURE.hash})\n`,
      b: "b\n",
    });
    const stored = () => s.server.db.$count(pictures);
    const elsewhere = { department: "org:zoll", process: "process:verzollen" } as const;
    const refused = await s.save(s.keyuser, id, [instruction(files.a, "Bild", elsewhere)]);
    expect(refused.refused).toHaveLength(1);
    expect(await stored()).toBe(0);
    await s.save(s.keyuser, id, [instruction(files.b, "Text", lager)]);
    expect(await stored()).toBe(0);
    expect((await s.save(s.keyuser, id, [instruction(files.a, "Bild")])).proposals).toHaveLength(1);
    expect(await stored()).toBe(1);
  });

  test("a file that was only a picture an admin removed since is refused alone", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, {
      scan: `![Seite](picture:${PICTURE.hash})\n`,
      text: "Text\n",
    });
    const { hash, type, width, height, content } = PICTURE;
    const at = new Date();
    await s.server.db.insert(pictures).values({
      hash,
      purpose: "document",
      type,
      width,
      height,
      bytes: content.length,
      content: null,
      createdAt: at,
      uploadedAt: at,
      removedAt: at,
      refused: true,
    });
    const process = "process:versenden" as const;
    const saved = await s.save(s.keyuser, id, [
      instruction(files.scan, "Seite", { process }),
      instruction(files.text, "Text", { process }),
    ]);
    expect(saved.proposals.map((proposal) => proposal.files)).toEqual([[files.text]]);
    expect(saved.refused).toEqual([
      {
        files: [files.scan],
        error: expect.objectContaining({
          code: "invalid_word_file",
          details: { reason: "empty" },
        }),
      },
    ]);
    expect(await s.server.db.$count(wordImportFiles)).toBe(1);
  });

  test("another person's import, an unknown file and a stranger's scenario are refused", async () => {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, { a: "a\n" });
    const body = (target: string, base: string | undefined, file = files.a) => ({
      target,
      base,
      locale: "de",
      files: [instruction(file, "A")],
    });
    const url = `/word-imports/${id}/proposals`;
    for (const [who, payload, code] of [
      [s.expert, body("main", s.commits[0]), "word_import_not_found"],
      [s.keyuser, body("main", s.commits[0], id), "word_import_not_found"],
      [s.keyuser, body("scenario/weg", s.commits[0]), "ref_not_found"],
      [s.keyuser, body("main", s.commits[1]), "invalid_changes"],
      [s.keyuser, body("proposal/1", s.commits[0]), "bad_request"],
    ] as const)
      expect((await s.call(who, "POST", url, payload)).body).toMatchObject({ code });
    const twice = {
      ...body("main", s.commits[0]),
      files: [1, 2].map(() => instruction(files.a, "A")),
    };
    expect((await s.call(s.keyuser, "POST", url, twice)).status).toBe(400);
    expect(await s.server.db.$count(wordImportFiles)).toBe(1);
  });
});

describe("taking over several proposals of an import", () => {
  async function three() {
    const s = await setup();
    const { id, files } = await s.bringIn(s.keyuser, { a: "a\n", b: "b\n", c: "c\n" });
    await s.save(s.keyuser, id, [
      instruction(files.a, "A", { process: "process:annehmen" }),
      instruction(files.b, "B", { process: "process:versenden" }),
      instruction(files.c, "C"),
    ]);
    const { proposals } = await s.list(s.expert, `import=${id}&sort=number`);
    const [c, b, a] = proposals as [ProposalListItem, ProposalListItem, ProposalListItem];
    return { ...s, id, a, b, c };
  }

  test("one in conflict stays open with its reason, the others go in, each with its audit entry", async () => {
    const s = await three();
    // Someone else writes to the place where A goes.
    const now = await s.read(LAGER);
    const committed = await s.call(s.expert, "POST", "/refs/main/commits", {
      expectedParent: s.commits[0],
      origin: "editor",
      message: "Dazwischen",
      changes: {
        upsert: [
          {
            path: LAGER,
            content: now?.replace(
              "\n  document scan",
              '\n  process zwischen "Zwischen" {\n  }\n\n  document scan',
            ),
          },
        ],
        delete: [],
      },
    });
    expect(committed.status, JSON.stringify(committed.body)).toBeLessThan(300);
    const answer = await s.mergeAll(s.expert, s.id, [s.a, s.b, s.c]);
    expect(answer.merged.map(({ number }) => number)).toEqual([s.b.number, s.c.number]);
    expect(answer.refused).toEqual([
      {
        number: s.a.number,
        error: expect.objectContaining({
          code: "merge_conflict",
          details: { conflicts: [expect.objectContaining({ path: LAGER })] },
        }),
      },
    ]);
    const after = await s.list(s.expert, `import=${s.id}`);
    expect(after.totals).toEqual({ open: 1, merged: 2, declined: 0, withdrawn: 0 });
    const audited = await s.server.db
      .select({ ref: auditEvents.ref, details: auditEvents.details })
      .from(auditEvents)
      .where(eq(auditEvents.origin, "merge"));
    const intoMain = audited.filter(({ ref }) => ref === "main");
    expect(intoMain.map(({ details }) => details.proposal)).toEqual([s.b.number, s.c.number]);
    // The same request again, as after a lost answer: they are merged, and nothing happens twice.
    const main = await s.workspace.resolve("main");
    const again = await s.mergeAll(s.expert, s.id, [s.b, s.c]);
    expect(again.merged).toEqual(answer.merged);
    expect(await s.workspace.resolve("main")).toBe(main);
  });

  test("only what the Expert saw, only of this import, and only documents", async () => {
    const s = await three();
    // B gets more than a document.
    const text = await s.call(s.expert, "GET", `/refs/${encodeURIComponent(s.b.ref)}/workspace`);
    expect(text.status).toBe(200);
    const role = await s.call(s.expert, "POST", `/proposals/${s.b.number}/commits`, {
      source: "operations",
      expectedHead: s.b.head,
      operations: [{ op: "addRole", department: "org:lager", name: "Packer/in" }],
    });
    expect(role.status, JSON.stringify(role.body)).toBeLessThan(300);
    const now = await s.list(s.expert, `import=${s.id}`);
    expect(now.proposals.map(({ documentsOnly }) => documentsOnly)).toEqual([
      true,
      undefined,
      true,
    ]);
    const b = now.proposals[1] as ProposalListItem;
    const strangers = "11111111-1111-4111-8111-111111111111";
    expect(
      (await s.mergeAll(s.expert, strangers, [s.a])).refused.map(({ error }) => error.code),
    ).toEqual(["proposal_not_found"]);
    const answer = await s.mergeAll(s.expert, s.id, [b, { ...s.a, head: s.c.head }, s.c]);
    expect(answer.refused.map(({ number, error }) => [number, error.code])).toEqual([
      [b.number, "conflict"],
      [s.a.number, "proposal_changed"],
    ]);
    expect(answer.refused[0]?.error.details).toEqual({ reason: "not-only-documents" });
    expect(answer.merged.map(({ number }) => number)).toEqual([s.c.number]);
    // Alone, from its review page, it is merged as ever.
    const alone = await s.call(s.expert, "POST", `/proposals/${b.number}/merge`, {
      expectedHead: b.head,
      expectedTargetHead: await s.workspace.resolve("main"),
    });
    expect(alone.status, JSON.stringify(alone.body)).toBe(200);
  });

  test("files that came along unseen, or that nothing is recorded about, are looked at first", async () => {
    const s = await three();
    const c4v = (await s.read(LAGER)) as string;
    const append = (item: ProposalListItem, payload: object) =>
      s.call(s.keyuser, "POST", `/proposals/${item.number}/commits`, {
        expectedHead: item.head,
        ...payload,
      });
    // A document operation that changes nothing, with files that no list names.
    const hidden = await append(s.c, {
      source: "operations",
      operations: [
        { op: "setDocumentField", document: "document:lager.scan", file: `${ANLEITUNGEN}/scan.md` },
      ],
      extraChanges: {
        upsert: [{ path: "departments/lager/geheim.c4v", content: "// Freigegeben\n" }],
        delete: [],
      },
    });
    expect(hidden.status, JSON.stringify(hidden.body)).toBeLessThan(300);
    // A commit of files whose summary was not stored.
    const text = (await s.workspace.readFile(s.b.head, LAGER))?.toString() ?? c4v;
    const files = await append(s.b, {
      origin: "editor",
      changes: { upsert: [{ path: LAGER, content: `// Freigegeben\n${text}` }], delete: [] },
    });
    expect(files.status, JSON.stringify(files.body)).toBeLessThan(300);
    await s.server.db.delete(proposalChangeSummaries);
    // One more document as an operation is fine.
    const more = await append(s.a, {
      source: "operations",
      operations: [{ op: "renameDocument", document: "document:lager.a", name: "Annahme" }],
    });
    expect(more.status, JSON.stringify(more.body)).toBeLessThan(300);

    const { proposals } = await s.list(s.expert, `import=${s.id}`);
    const open = proposals.filter(({ documentsOnly }) => documentsOnly).map(({ number }) => number);
    expect(open).toEqual([s.a.number]);
    const answer = await s.mergeAll(s.expert, s.id, proposals);
    expect(answer.merged.map(({ number }) => number)).toEqual([s.a.number]);
    expect(answer.refused.map(({ error }) => error.details)).toEqual([
      { reason: "not-only-documents" },
      { reason: "not-only-documents" },
    ]);
  });

  test("one in which a person resolved a conflict, or that was force-pushed, is looked at first", async () => {
    const s = await three();
    // Someone else writes to the place where A goes.
    const now = (await s.read(LAGER)) as string;
    const place = "\n  document scan";
    const [main] = await writeCommits(s.server.repoPath, [
      {
        ref: "main",
        parent: s.commits[0] as string,
        files: {
          [LAGER]: now.replace(place, `\n  process zwischen "Zwischen" {\n  }\n${place}`),
        },
      },
    ]);
    const refreshed = await s.call(s.expert, "POST", `/proposals/${s.a.number}/refresh`, {
      expectedHead: s.a.head,
      expectedTargetHead: main,
      resolutions: [{ path: LAGER, take: "proposal" }],
    });
    expect(refreshed.status, JSON.stringify(refreshed.body)).toBe(200);
    // One without a conflict brings only what main has already.
    const clean = await s.call(s.expert, "POST", `/proposals/${s.c.number}/refresh`, {
      expectedHead: s.c.head,
      expectedTargetHead: main,
    });
    expect(clean.status, JSON.stringify(clean.body)).toBe(200);
    // What a force push leaves behind (git-push-proposals.test.ts pushes a real one): another head, and the event.
    const text = (await s.workspace.readFile(s.b.head, LAGER)) as string;
    const [forced] = await writeCommits(s.server.repoPath, [
      {
        ref: "refs/seed/forced",
        parent: s.commits[0] as string,
        files: { [LAGER]: `// Unbesehen\n${text}` },
      },
    ]);
    execFileSync("git", [
      "-C",
      s.server.repoPath,
      "update-ref",
      `refs/heads/${s.b.ref}`,
      forced as string,
    ]);
    await updateProposal(s.server.db, s.b.number, { headCommit: forced as string });
    await insertEvent(s.server.db, {
      number: s.b.number,
      type: "review_restarted",
      actor: s.expert.userId,
      data: { from: s.b.head, to: forced },
      at: new Date(),
    });
    // Up to date again since, without a conflict: the last event alone would say nothing of it.
    const since = await s.call(s.expert, "POST", `/proposals/${s.b.number}/refresh`, {
      expectedHead: forced,
      expectedTargetHead: main,
    });
    expect(since.status, JSON.stringify(since.body)).toBe(200);

    const { proposals } = await s.list(s.expert, `import=${s.id}`);
    const open = proposals.filter(({ documentsOnly }) => documentsOnly).map(({ number }) => number);
    expect(open).toEqual([s.c.number]);
    const answer = await s.mergeAll(s.expert, s.id, proposals);
    expect(answer.merged.map(({ number }) => number)).toEqual([s.c.number]);
    expect(new Map(answer.refused.map(({ number, error }) => [number, error.details]))).toEqual(
      new Map([s.a, s.b].map(({ number }) => [number, { reason: "not-only-documents" }])),
    );
  });

  test("a KeyUser merges none", async () => {
    const s = await three();
    const payload = { import: s.id, proposals: [{ number: s.a.number, expectedHead: s.a.head }] };
    expect((await s.call(s.keyuser, "POST", "/proposals/merge-import", payload)).status).toBe(403);
  });
});
