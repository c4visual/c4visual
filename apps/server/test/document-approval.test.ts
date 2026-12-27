import type { ChangedEntry } from "@c4visual/workspace";
import { describe, expect, test, vi } from "vitest";
import {
  type DocumentDecision,
  documentApprovalAt,
  placeOf,
  sameWithoutBlocks,
  withoutBlocks,
} from "../src/proposals/document-approval.ts";
import { type SeedCommit, useSeededRepository } from "./git-seed.ts";
import { type TestServer, useTestServer } from "./helpers.ts";
import { UPLOAD_TIMEOUT, WORKSPACE_CONFIG } from "./model-fixtures.ts";

// Which department may approve a proposal (ADR-0051), decided from the target's head and the merge result: every kind of
// change that is nothing but documents, and one case for each thing that needs an Expert. The rights and the
// routes: document-approval-routes.test.ts.
vi.setConfig({ testTimeout: UPLOAD_TIMEOUT });
const startServer = useTestServer({ warm: true, compiles: true });

const LAGER = "departments/lager/lager.c4v";
const SECOND = "departments/lager/versand/versand.c4v";
const SCAN = "departments/lager/anleitungen/scan.md";
const LOOSE = "departments/lager/lose.md";
const EMPTY = "departments/lager/leer/leer.c4v";
const DRAWING = "departments/lager/annehmen.bpmn";
const ZOLL = "departments/zoll/zoll.c4v";
const GUIDES = "catalog/anleitungen.c4v";

const lager = `// Lager: Stand Januar
department lager "Lager" {
  role lagerist "Lagerist/in"

  process annehmen "Ware annehmen" {
    step scannen "Scannen" { role lagerist }
    step buchen "Buchen" { role lagerist }
  }

  document scan "Ware scannen" {
    kind work_instruction
    file "anleitungen/scan.md"
    describes annehmen step "scannen"
  }

  // Nur im Winter
  process heizen "Heizen" {
  }
}
`;
const zoll = `department zoll "Zoll" {
  process verzollen "Verzollen" {
  }

  document merkblatt "Merkblatt" { kind work_instruction url "https://dms.example/1" }
}
`;
const versand = `department lager {
  process versenden "Ware versenden" {
  }
}
`;
const drawing = (x: number) => `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="d" targetNamespace="x">
  <bpmn:process id="annehmen"><bpmn:task id="scannen" name="Scannen" /></bpmn:process>
  <bpmndi:BPMNDiagram id="dia"><bpmndi:BPMNPlane id="p" bpmnElement="annehmen"><bpmndi:BPMNShape id="s" bpmnElement="scannen"><dc:Bounds x="${x}" y="0" width="100" height="80" /></bpmndi:BPMNShape></bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>
`;
const BASE: Readonly<Record<string, string>> = {
  "c4visual.json": WORKSPACE_CONFIG,
  "README.md": "Muster\n",
  "catalog/organization.c4v": 'company muster "Muster GmbH" {\n}\n',
  "catalog/systems.c4v": 'system erp "ERP" {\n  category erp\n}\n',
  [GUIDES]: 'document stoerung "Störung" {\n  kind system_guide\n  file "stoerung.md"\n}\n',
  "catalog/stoerung.md": "Neu starten.\n",
  [LAGER]: lager,
  [SECOND]: versand,
  [EMPTY]: "department lager { }\n",
  [SCAN]: "# Scannen\n",
  [LOOSE]: "Kein Dokument nennt diese Datei.\n",
  [DRAWING]: drawing(0),
  "departments/lager/foto.txt": "kein Teil des Modells\n",
  [ZOLL]: zoll,
};

const edit = (text: string, from: string, to: string) => {
  expect(text).toContain(from);
  return text.replace(from, to);
};
const BLOCK = lager.slice(lager.indexOf("  document scan"), lager.indexOf("  // Nur im Winter"));
const NEW = `  document packen "Packen" {
    kind work_instruction
    file "anleitungen/packen.md"

    // Der Text kommt vom Schichtleiter
    describes annehmen
  }
`;
const PACKEN = "departments/lager/anleitungen/packen.md";

type Change = Pick<SeedCommit, "files" | "entries" | "delete" | "merge">;

/** Changes that are nothing but documents of the Lager. */
const DOCUMENTS: Readonly<Record<string, Change>> = {
  "another text": { files: { [SCAN]: "# Scannen\n\nZuerst das Licht an.\n" } },
  "a new document between two declarations": {
    files: { [LAGER]: edit(lager, "  document scan", `${NEW}\n  document scan`), [PACKEN]: "x\n" },
  },
  "a new document right below a brace, without a blank line": {
    files: { [LAGER]: edit(lager, "  role", `${NEW}  role`), [PACKEN]: "x\n" },
  },
  "a new document in the second file": {
    files: {
      [SECOND]: edit(versand, "  }\n}", `  }\n\n${edit(NEW, "anleitungen/", "../anleitungen/")}}`),
      [PACKEN]: "x\n",
    },
  },
  "two new documents on one line": {
    files: {
      [LAGER]: edit(
        lager,
        "  document scan",
        '  document a "A" { kind test_case url "https://a.example" } document b "B" { kind test_case url "https://b.example" }\n\n  document scan',
      ),
    },
  },
  "the first document of a department written on one line": {
    files: {
      [EMPTY]: `department lager {\n${NEW.replace("anleitungen/", "../anleitungen/")}}\n`,
      [PACKEN]: "x\n",
    },
  },
  "another name": { files: { [LAGER]: edit(lager, '"Ware scannen"', '"Ware erfassen"') } },
  "another id": { files: { [LAGER]: edit(lager, "document scan", "document erfassen") } },
  "another kind": { files: { [LAGER]: edit(lager, "kind work_instruction", "kind test_case") } },
  "an address in place of the text": {
    files: {
      [LAGER]: edit(lager, 'file "anleitungen/scan.md"', 'url "https://dms.example/7"'),
    },
    delete: [SCAN],
  },
  "another step": { files: { [LAGER]: edit(lager, 'step "scannen"', 'step "buchen"') } },
  "a comment inside the document": {
    files: { [LAGER]: edit(lager, "    describes", "    // geprüft\n    describes") },
  },
  "a moved text": {
    files: {
      [LAGER]: edit(lager, "anleitungen/scan.md", "scan.md"),
      "departments/lager/scan.md": "# Scannen\n",
    },
    delete: [SCAN],
  },
  "a document further down": {
    files: {
      [LAGER]: edit(
        edit(lager, BLOCK, ""),
        'heizen "Heizen" {\n  }\n',
        `heizen "Heizen" {\n  }\n\n${BLOCK.trimEnd()}\n`,
      ),
    },
  },
  "a removed document with its text": {
    files: { [LAGER]: edit(lager, BLOCK, "") },
    delete: [SCAN],
  },
  "a removed document that leaves its blank line": {
    files: { [LAGER]: edit(lager, `${BLOCK.trimEnd()}\n`, "") },
    delete: [SCAN],
  },
  "a loose text that a new document names": {
    files: {
      [LAGER]: edit(
        lager,
        "  document scan",
        '  document lose "Lose" { kind test_case file "lose.md" }\n\n  document scan',
      ),
      [LOOSE]: "Jetzt mit Dokument.\n",
    },
  },
};

/** Zoll's document in a file of the Lager: an error the target has, which no gate refuses again. */
const MISPLACED = `${versand}department zoll {
  document fremd "Fremd" { kind test_case url "https://x.example" }
}
`;

/** Changes that need an Expert, with the reason. */
const OTHERS: Readonly<Record<string, readonly [reason: string, change: Change]>> = {
  "a changed process in the same file": [
    "content",
    { files: { [LAGER]: edit(lager, '"Ware annehmen"', '"Ware prüfen"'), [SCAN]: "neu\n" } },
  ],
  "a changed comment": ["content", { files: { [LAGER]: edit(lager, "Januar", "Februar") } }],
  "a changed comment beside a new document": [
    "content",
    {
      files: {
        [LAGER]: edit(
          edit(lager, "  document scan", `${NEW}\n  document scan`),
          "Winter",
          "Sommer",
        ),
        [PACKEN]: "x\n",
      },
    },
  ],
  "a comment behind a document": [
    "content",
    { files: { [LAGER]: edit(lager, 'scannen"\n  }', 'scannen"\n  } // alt') } },
  ],
  "a comment that goes with its document": [
    "content",
    {
      files: { [LAGER]: edit(lager, BLOCK, "").replace("  // Nur im Winter\n", "") },
      delete: [SCAN],
    },
  ],
  "a space between the braces of an empty block": [
    "content",
    { files: { [EMPTY]: "department lager {}\n" } },
  ],
  "a blank line somewhere else": [
    "content",
    { files: { [LAGER]: edit(lager, "  role lagerist", "\n  role lagerist") } },
  ],
  "two blank lines with one document": [
    "content",
    { files: { [LAGER]: edit(lager, BLOCK, `${BLOCK}\n\n`) } },
  ],
  "another order of two processes": [
    "content",
    {
      files: {
        [SECOND]: `department lager {\n  process zwei "Zwei" {\n  }\n  process versenden "Ware versenden" {\n  }\n}\n`,
      },
    },
  ],
  "a syntax error behind a document": [
    "content",
    { files: { [LAGER]: edit(lager, "  // Nur im Winter", "  }}\n  // Nur im Winter") } },
  ],
  "a document of another department in the folder": [
    "content",
    {
      files: {
        [SECOND]: `${versand}department zoll {\n  document fremd "Fremd" { kind test_case url "https://x.example" }\n}\n`,
      },
    },
  ],
  "a comment inside another department's document in the folder": [
    "content",
    // On a target that holds the misplaced block already (see the seed).
    { files: { [SECOND]: edit(MISPLACED, "kind", "/* alt */ kind") } },
  ],
  "a moved .c4v file": [
    "file",
    { files: { "departments/lager/neu.c4v": versand }, delete: [SECOND] },
  ],
  "a new .c4v file with a document": [
    "file",
    {
      files: {
        "departments/lager/neu.c4v":
          'department lager {\n  document neu "Neu" { kind test_case url "https://x.example" }\n}\n',
      },
    },
  ],
  "a deleted .c4v file": ["file", { delete: [SECOND] }],
  "a changed drawing beside a text": [
    "file",
    { files: { [DRAWING]: drawing(40), [SCAN]: "neu\n" } },
  ],
  "the README of the repository": ["file", { files: { "README.md": "neu\n", [SCAN]: "neu\n" } }],
  "a file C4visual does not read, in the own folder": [
    "file",
    { files: { "departments/lager/foto.txt": "neu\n", [SCAN]: "neu\n" } },
  ],
  "the settings of the workspace": [
    "file",
    {
      files: {
        "c4visual.json": JSON.stringify({ ...JSON.parse(WORKSPACE_CONFIG), currency: "CHF" }),
      },
    },
  ],
  "a text that became a link": [
    "file",
    { entries: { [SCAN]: { mode: "120000", content: "../zoll.md" } } },
  ],
  "another department's document as well": [
    "departments",
    { files: { [SCAN]: "neu\n", [ZOLL]: edit(zoll, "dms.example/1", "dms.example/2") } },
  ],
  "a document in the catalog": ["catalog", { files: { "catalog/stoerung.md": "Zweimal.\n" } }],
  "a text no document names": ["text", { files: { [LOOSE]: "neu\n" } }],
  "a new text no document names": ["text", { files: { "departments/lager/neu.md": "neu\n" } }],
  "a text the catalog names too": [
    "text",
    {
      // The guide is on the target already (see the seed); its text lies in the wrong folder.
      files: { "departments/lager/geteilt.md": "neu\n" },
    },
  ],
  "a text nobody can read": [
    "text",
    { entries: { [SCAN]: { mode: "100644", content: Buffer.from("Prüfen\n", "latin1") } } },
  ],
};

const SHARED = {
  [GUIDES]: `${BASE[GUIDES]}document geteilt "Geteilt" {\n  kind system_guide\n  file "../departments/lager/geteilt.md"\n}\n`,
  "departments/lager/geteilt.md": "alt\n",
  [SECOND]: edit(
    versand,
    "  }\n}",
    '  }\n  document geteilt "Geteilt" { kind test_case file "../geteilt.md" }\n}',
  ),
};
const changes = [...Object.values(DOCUMENTS), ...Object.values(OTHERS).map(([, change]) => change)];
const seeded = useSeededRepository(
  [
    { ref: "main", parent: null, files: BASE },
    { ref: "scenario/geteilt", parent: 0, files: SHARED },
    // Main went on: another process, and a comment in the very file the proposals change.
    {
      ref: "scenario/weiter",
      parent: 0,
      files: { [LAGER]: edit(lager, "Januar", "März"), "README.md": "Weiter\n" },
    },
    { ref: null, parent: null, files: { "x.txt": "fremd\n" } },
    ...changes.map((change): SeedCommit => ({ ref: null, parent: 0, ...change })),
    { ref: null, parent: 1, files: { "departments/lager/geteilt.md": "neu\n" } },
    { ref: null, parent: 0, files: { [SECOND]: MISPLACED } },
    {
      ref: null,
      parent: 4 + changes.length + 1,
      files: { [SECOND]: edit(MISPLACED, "kind", "/* alt */ kind") },
    },
  ],
  { answerRepeats: true },
);
const FIRST = 4;

async function setup() {
  const { commits, copy } = seeded();
  const { repoPath, workspace } = await copy();
  const server: TestServer = await startServer({ config: { repoPath }, deps: { workspace } });
  const decide = (
    head: string | undefined,
    target = commits[0],
    from: Parameters<typeof documentApprovalAt>[1] = { origin: "editor", sourceHead: null },
  ): Promise<DocumentDecision> =>
    documentApprovalAt({ workspace, models: server.app.models }, from, {
      head: head as string,
      targetHead: target as string,
    });
  return { commits, decide };
}

describe("a proposal with nothing but documents of one department", () => {
  test("is that department's, whatever was done to the documents", async () => {
    const { commits, decide } = await setup();
    const found: Record<string, unknown> = {};
    for (const [index, name] of Object.keys(DOCUMENTS).entries()) {
      const { paths, ...decision } = await decide(commits[FIRST + index]);
      found[name] = decision;
      const { files = {}, delete: gone = [] } = DOCUMENTS[name] as Change;
      expect(paths, name).toEqual([...Object.keys(files), ...gone].sort());
    }
    expect(found).toEqual(
      Object.fromEntries(Object.keys(DOCUMENTS).map((name) => [name, { department: "lager" }])),
    );
  });

  test("stays so when the target went on, and only then conflicts when both changed the text", async () => {
    const { commits, decide } = await setup();
    const at = (name: string) => commits[FIRST + Object.keys(DOCUMENTS).indexOf(name)];
    const removed = at("a removed document with its text");
    expect(await decide(removed, commits[2])).toEqual({
      department: "lager",
      paths: [SCAN, LAGER],
    });
    expect(await decide(removed, at("another text"))).toMatchObject({ expertsOnly: "conflict" });
    // Merged already: nothing is left to approve.
    expect(await decide(removed, removed)).toEqual({ expertsOnly: "nothing", paths: [] });
  });

  test("needs an Expert when it comes from a scenario, or has no history in common", async () => {
    const { commits, decide } = await setup();
    const text = commits[FIRST];
    const target = commits[0];
    expect(await decide(text, target, { origin: "scenario", sourceHead: text as string })).toEqual({
      expertsOnly: "scenario",
      paths: [],
    });
    expect(await decide(commits[3])).toEqual({ expertsOnly: "target", paths: [] });
  });
});

describe("a proposal with anything else", () => {
  test("needs an Expert, with the reason", async () => {
    const { commits, decide } = await setup();
    const start = FIRST + Object.keys(DOCUMENTS).length;
    const found: Record<string, unknown> = {};
    for (const [index, name] of Object.keys(OTHERS).entries()) {
      const [head, target] =
        name === "a text the catalog names too"
          ? [commits.at(-3), commits[1]]
          : name === "a comment inside another department's document in the folder"
            ? commits.slice(-2).reverse()
            : [commits[start + index], commits[0]];
      const decision = await decide(head, target);
      found[name] = "expertsOnly" in decision ? decision.expertsOnly : decision;
    }
    expect(found).toEqual(
      Object.fromEntries(Object.entries(OTHERS).map(([name, [reason]]) => [name, reason])),
    );
  });

  test("a changed file mode needs an Expert, and so does a name the app never writes", () => {
    const entry = (path: string, from: string, to: string): ChangedEntry => ({
      path,
      status: "M",
      from: { mode: from, oid: "a" },
      to: { mode: to, oid: "b" },
    });
    expect(placeOf([entry(LAGER, "100755", "100755")])).toEqual({ department: "lager" });
    expect(placeOf([entry(LAGER, "100644", "100755")])).toEqual({ expertsOnly: "file" });
    expect(placeOf([entry(SCAN, "100644", "160000")])).toEqual({ expertsOnly: "file" });
    for (const name of ["a\ufffd.md", "a:b.md", ".git/x.md", "x.MD"]) {
      const path = `departments/lager/${name}`;
      expect(placeOf([entry(path, "100644", "100644")]), name).toEqual({ expertsOnly: "file" });
    }
  });
});

describe("a file without its document blocks", () => {
  const block = (startLine: number, start: number, endLine: number, end: number) => ({
    provenance: {
      file: "a",
      range: {
        start: { line: startLine, character: start },
        end: { line: endLine, character: end },
      },
      selectionRange: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } },
      local: false,
    },
  });
  const same = (
    a: string,
    ofA: ReturnType<typeof block>[],
    b: string,
    ofB: ReturnType<typeof block>[] = [],
  ) => sameWithoutBlocks(withoutBlocks(a, ofA, "a"), withoutBlocks(b, ofB, "a"));

  test("a block takes its lines and one blank line with it, above or below, never two", () => {
    expect(same("a\n\n  D\n\nb\n", [block(2, 2, 2, 3)], "a\n\nb\n")).toBe(true);
    expect(same("a\n  D\nb\n", [block(1, 2, 1, 3)], "a\nb\n")).toBe(true);
    expect(same("a\n\n  D\nb\n", [block(2, 2, 2, 3)], "a\nb\n")).toBe(true);
    expect(same("a\n\n  D\n\nb\n", [block(2, 2, 2, 3)], "a\nb\n")).toBe(false);
    expect(same("a\n\nb\n", [], "a\nb\n")).toBe(false);
  });

  test("a block on a shared line leaves the rest of the line", () => {
    expect(same("a { D }\n", [block(0, 4, 0, 5)], "a { }\n")).toBe(true);
    expect(same("  D // c\n", [block(0, 2, 0, 3)], " // c\n")).toBe(true);
    expect(same("  D // c\n", [block(0, 2, 0, 3)], "")).toBe(false);
  });

  test("the braces of an empty block open for a document between them, and for no other", () => {
    const opened = [block(1, 2, 1, 3)];
    for (const before of ["a {}\n", "a { }\n"])
      expect(same("a {\n  D\n}\n", opened, before)).toBe(true);
    expect(same("  a {\n    D\n  } // c\n", [block(1, 4, 1, 5)], "  a {} // c\n")).toBe(true);
    expect(same("a {\n  D\n} // c\n", opened, "a {} // d\n")).toBe(false);
    expect(same("a { }\n", [], "a {}\n")).toBe(false);
    expect(same("a {\n}\n", [], "a {}\n")).toBe(false);
    // A document behind the braces says nothing about what stands between them.
    expect(same("a {} D\n", [block(0, 5, 0, 6)], "a { } D\n", [block(0, 6, 0, 7)])).toBe(false);
  });

  test("the last line break counts, and blocks of another file do not", () => {
    expect(same("a\n", [], "a")).toBe(false);
    const elsewhere = { provenance: { ...block(0, 0, 0, 1).provenance, file: "b" } };
    expect(
      sameWithoutBlocks(withoutBlocks("a", [elsewhere], "a"), withoutBlocks("", [], "a")),
    ).toBe(false);
  });
});
