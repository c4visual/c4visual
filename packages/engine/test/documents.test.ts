import { createHash } from "node:crypto";
import { applyOperations, compile, createCompiler } from "@c4visual/engine";
import {
  contentIdOf,
  type DocumentFile,
  diagnosticsDelta,
  documentFacts,
  introducesErrors,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { fileSet } from "./helpers";

// The Markdown files of a workspace (spec 1.6, ADR-0049) are an input of their own: a list with
// content ids. A text never reaches the compile.

const FILES = fileSet({ "catalog/org.c4v": `company muster "Muster GmbH" { }` });
const document = (path: string, text = path): DocumentFile => ({ path, id: contentIdOf(text) });
const ERP = document("catalog/erp.md");
const BROKEN: DocumentFile = { path: "catalog/latin1.md", id: null, unreadable: "encoding" };

test("a content id is git's id of the text's blob, at every length around a block", () => {
  const git = (text: string) =>
    createHash("sha1")
      .update(`blob ${Buffer.byteLength(text, "utf8")}\0${text}`)
      .digest("hex");
  for (const character of ["a", "ü", "€", "🏭"]) {
    for (let length = 0; length <= 130; length++) {
      const text = character.repeat(length);
      expect(contentIdOf(text), `${length} × ${character}`).toBe(git(text));
    }
  }
  const long = "Bestellung öffnen, prüfen und speichern. ".repeat(500);
  expect(contentIdOf(long)).toBe(git(long));
  expect(contentIdOf("a\ud800b")).toBe(git("a\ufffdb"));
});

describe("compile with documents", () => {
  test("counts them, in any order, and an unreadable one stops nothing", async () => {
    const result = await compile(FILES, [BROKEN, ERP]);
    expect(result.stats.files).toMatchObject({ catalog: 1, document: 2, ignored: 0 });
    expect(result.diagnostics.map(({ code, params }) => [code, params.file])).toEqual([
      ["C4V-DOC-002", "catalog/erp.md"],
      ["C4V-DOC-005", "catalog/latin1.md"],
    ]);
    expect(Object.keys(result.model.elements)).toEqual(["org:muster"]);
    expect(await compile(FILES, [ERP, BROKEN])).toEqual(result);
  });

  test("a text among the files is no input", async () => {
    const files = new Map([...FILES, ["catalog/erp.md", "system { broken"]]);
    expect(await compile(files)).toEqual(await compile(FILES));
  });

  test("the incremental compiler keeps the list until a change names another", async () => {
    const compiler = createCompiler();
    expect(await compiler.load(FILES, [ERP])).toEqual(await compile(FILES, [ERP]));
    const change = [["catalog/erp.c4v", `system erp "ERP" { }`]] as const;
    const next = new Map([...FILES, ...change]);
    expect(await compiler.update({ upsert: change })).toEqual(await compile(next, [ERP]));
    expect(await compiler.update({ documents: [] })).toEqual(await compile(next));
  });
});

describe("a document carries the content id of its text", () => {
  const files = fileSet({
    "catalog/org.c4v": `company muster "Muster GmbH" { }`,
    "catalog/erp.c4v": `document erp "ERP" { kind system_guide  file "erp.md" }`,
  });
  const content = (result: Awaited<ReturnType<typeof compile>>) => {
    const element = result.model.elements["document:erp"];
    return element?.kind === "document" ? element.content : undefined;
  };

  test("a changed text changes the document, also in the incremental compiler", async () => {
    const compiler = createCompiler();
    expect(content(await compiler.load(files, [ERP]))).toBe(ERP.id);
    const changed = document(ERP.path, "anders");
    const next = await compiler.update({ documents: [changed] });
    expect(content(next)).toBe(changed.id);
    expect(next).toEqual(await compile(files, [changed]));
  });

  test("absent without the file and for an unreadable one", async () => {
    expect(content(await compile(files))).toBeUndefined();
    const unreadable: DocumentFile = { path: ERP.path, id: null, unreadable: "size" };
    expect(content(await compile(files, [unreadable]))).toBeUndefined();
  });
});

describe("applyOperations with documents", () => {
  const operation = {
    op: "setDescription",
    element: "org:muster",
    description: "Ein Hersteller",
  } as const;
  const apply = async (options: Parameters<typeof applyOperations>[2]) => {
    const applied = await applyOperations(FILES, [operation], options);
    if (!applied.ok) throw new Error(applied.failure.reason);
    return applied;
  };

  test("the result is compiled with the workspace's documents", async () => {
    expect((await apply({ documents: [ERP] })).result.stats.files.document).toBe(1);
  });

  test("extra changes may write and delete a text", async () => {
    const applied = await apply({
      documents: [ERP, document("catalog/alt.md")],
      extraChanges: {
        upsert: [
          { path: "catalog/neu.md", content: "Neu\n" },
          { path: ERP.path, content: ERP.path },
        ],
        delete: ["catalog/alt.md", "catalog/fehlt.md"],
      },
    });
    // The unchanged text is no change, a missing one no delete.
    expect([...applied.files.keys()]).toEqual(["catalog/neu.md", "catalog/org.c4v"]);
    expect(applied.deleted).toEqual(["catalog/alt.md"]);
    expect(applied.result.stats.files.document).toBe(2);
  });
});

describe("findings about documents", () => {
  const FILE = "departments/einkauf/bestellen.md";
  const files = fileSet({
    "catalog/org.c4v": `company muster "Muster GmbH" { }`,
    "departments/einkauf/einkauf.c4v": `department einkauf "Einkauf" {
  process p2p "Beschaffung" { category support  step anlegen "Anlegen" { } }
  document anleitung "Anleitung" {
    kind work_instruction
    file "bestellen.md"
    describes p2p step "fehlt"
  }
}
`,
  });
  const codes = ({ diagnostics }: Awaited<ReturnType<typeof compile>>) =>
    diagnostics.map(({ code }) => code);

  test("without a list the caller does not know the texts: nothing is called missing or left over", async () => {
    expect(codes(await compile(files))).toEqual(["C4V-DOC-004"]);
    expect(codes(await compile(files, []))).toEqual(["C4V-DOC-001", "C4V-DOC-004"]);
    const other = document("departments/einkauf/anderer.md");
    expect(codes(await compile(files, [document(FILE)]))).toEqual(["C4V-DOC-004"]);
    expect(codes(await compile(files, [document(FILE), other]))).toEqual([
      "C4V-DOC-002",
      "C4V-DOC-004",
    ]);
    // A text that cannot be read exists, and has one finding.
    const latin1 = { path: FILE, id: null, unreadable: "encoding" } as const;
    expect(codes(await compile(files, [latin1]))).toEqual(["C4V-DOC-005", "C4V-DOC-004"]);
  });

  test("the incremental compiler and a plan of operations find the same", async () => {
    const compiler = createCompiler();
    expect(await compiler.load(files)).toEqual(await compile(files));
    expect(await compiler.update({ documents: [] })).toEqual(await compile(files, []));
    const list = [document(FILE)];
    expect(await compiler.update({ documents: list })).toEqual(await compile(files, list));

    const operation = { op: "setDescription", element: "process:p2p", description: "Neu" } as const;
    const plan = async (options: Parameters<typeof applyOperations>[2]) => {
      const applied = await applyOperations(files, [operation], options);
      if (!applied.ok) throw new Error(applied.failure.reason);
      return codes(applied.result);
    };
    expect(await plan({})).toEqual(["C4V-DOC-004"]);
    expect(await plan({ documents: [] })).toEqual(["C4V-DOC-001", "C4V-DOC-004"]);
    // An extra text counts only for a caller that knows the others.
    const extraChanges = { upsert: [{ path: FILE, content: "Text" }], delete: [] };
    expect(await plan({ documents: [], extraChanges })).toEqual(["C4V-DOC-004"]);
    expect(await plan({ extraChanges })).toEqual(["C4V-DOC-004"]);
  });

  test("a text the parser lost is the syntax error's, not a missing one as well", async () => {
    const path = "departments/einkauf/einkauf.c4v";
    const broken = (statement: string) =>
      new Map(files).set(path, files.get(path)?.replace('file "bestellen.md"', statement) ?? "");
    // With the text in the workspace: it is not called needless either.
    for (const statement of [
      "file bestellen.md",
      "file",
      'file "bestellen.md',
      'fiel "bestellen.md"',
      'url "https://dms.example',
    ]) {
      const found = codes(await compile(broken(statement), [document(FILE)]));
      expect(found, statement).toContain("C4V-SYN-001");
      expect(found, statement).not.toContain("C4V-DOC-001");
      expect(found, statement).not.toContain("C4V-DOC-002");
    }
    // Without a syntax error in the document, the missing statement is the finding.
    expect(codes(await compile(broken(""), []))).toEqual(["C4V-DOC-001", "C4V-DOC-004"]);
  });

  test("a document whose name is no string lost its text to the syntax error too", async () => {
    const path = "departments/e/e.c4v";
    for (const name of ["Bestellen", "„Bestellen“", "'Bestellen'"]) {
      const text = `department e "E" { document d ${name} { kind work_instruction  file "x.md" } }`;
      const found = codes(
        await compile(fileSet({ [path]: text }), [document("departments/e/x.md")]),
      );
      expect(
        found.filter((code) => code.startsWith("C4V-DOC-")),
        name,
      ).toEqual([]);
      expect(
        found.some((code) => code.startsWith("C4V-SYN-")),
        name,
      ).toBe(true);
    }
  });

  test("a department without a valid id is a department: the kinds of its documents fit", async () => {
    for (const head of [
      'department "Einkauf"',
      "department",
      'department 1a "A"',
      'department ö "Ö"',
    ]) {
      const text = `${head} { document d "D" { kind work_instruction  file "x.md" } }`;
      const found = codes(await compile(fileSet({ "departments/e/e.c4v": text }), []));
      expect(
        found.some((code) => code.startsWith("C4V-SYN-")),
        head,
      ).toBe(true);
      expect(found, head).not.toContain("C4V-VAL-001");
    }
  });

  test("a document that lost nothing keeps its finding beside a syntax error", async () => {
    const found = async (text: string) =>
      codes(await compile(fileSet({ "departments/e/e.c4v": text }), []));
    // Without `kind` (C4V-SYN-001 as well): two mistakes, so mending one brings no new error.
    expect(await found('department e "E" { document d "D" { } }')).toEqual(
      expect.arrayContaining(["C4V-DOC-001", "C4V-SYN-001"]),
    );
    // The department's closing brace is missing, behind the document.
    expect(await found('department e "E" { document d "D" { kind work_instruction }')).toEqual(
      expect.arrayContaining(["C4V-DOC-001", "C4V-SYN-001"]),
    );
  });

  test("a document in the wrong place has the finding of its place only", async () => {
    const wrong = (path: string, text: string) =>
      compile(fileSet({ "catalog/org.c4v": `company muster "Muster GmbH" { }`, [path]: text }), [
        document(`${path.slice(0, path.lastIndexOf("/"))}/x.md`),
      ]);
    const body = 'document d "D" { kind work_instruction  file "x.md" }';
    const folder = await wrong(
      "departments/kauf/e.c4v",
      `department einkauf "Einkauf" { ${body} }`,
    );
    expect(codes(folder)).toEqual(["C4V-FILE-001"]);
    const top = await wrong("departments/e/e.c4v", `department e "E" { }\n${body}`);
    expect(codes(top)).toEqual(["C4V-FILE-002"]);
  });

  test("a text moved with its document changes no finding; one deleted alone is a new error", async () => {
    const moved = "departments/einkauf/texte/bestellen.md";
    const before = await compile(files, [document(FILE)]);
    const alone = await compile(files, []);
    expect(introducesErrors(diagnosticsDelta(before.diagnostics, alone.diagnostics))).toBe(true);
    const path = "departments/einkauf/einkauf.c4v";
    const text = files.get(path)?.replace('"bestellen.md"', '"texte/bestellen.md"') ?? "";
    const both = await compile(new Map(files).set(path, text), [document(moved, FILE)]);
    const delta = diagnosticsDelta(before.diagnostics, both.diagnostics);
    expect(delta).toEqual({ introduced: [], resolved: [] });
    // A text nobody names stays the same finding when its file moves.
    const readme = document("departments/einkauf/README.md");
    const old = await compile(files, [document(FILE), readme]);
    const next = await compile(files, [document(FILE), { ...readme, path: "catalog/README.md" }]);
    const movedPaths = { [readme.path]: "catalog/README.md" };
    expect(diagnosticsDelta(old.diagnostics, next.diagnostics, { movedPaths })).toEqual({
      introduced: [],
      resolved: [],
    });
  });
});

describe("the facts a document rests on (ADR-0049 §7)", () => {
  const DRAWING = `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" id="D" targetNamespace="urn:test">
  <bpmn:process id="P">
    <bpmn:laneSet id="LS">
      <bpmn:lane id="Lane_E"><bpmn:flowNodeRef>S</bpmn:flowNodeRef><bpmn:flowNodeRef>bestellen</bpmn:flowNodeRef><bpmn:flowNodeRef>pruefen</bpmn:flowNodeRef></bpmn:lane>
      <bpmn:lane id="Lane_L" />
    </bpmn:laneSet>
    <bpmn:startEvent id="S" />
    <bpmn:task id="bestellen" name="Bestellen" />
    <bpmn:userTask id="pruefen" name="Prüfen" />
    <bpmn:sequenceFlow id="F1" sourceRef="S" targetRef="bestellen" />
    <bpmn:sequenceFlow id="F2" sourceRef="bestellen" targetRef="pruefen" />
  </bpmn:process>
  <bpmndi:BPMNDiagram id="DI"><bpmndi:BPMNPlane id="PL" bpmnElement="P">
    <bpmndi:BPMNShape id="SH" bpmnElement="bestellen"><dc:Bounds x="100" y="80" width="100" height="80" /></bpmndi:BPMNShape>
  </bpmndi:BPMNPlane></bpmndi:BPMNDiagram>
</bpmn:definitions>`;
  const DEPARTMENT = `department einkauf "Einkauf" {
  role einkaeufer "Einkäufer/in"
  role leiter "Leitung"
  process p2p "P2P" {
    bpmn "p2p.bpmn"
    lane Lane_E { role einkaeufer }
    lane Lane_L { role leiter }
    step bestellen { manual }
  }
  document ganz "Ganz" { kind work_instruction  url "https://dms.example/1"  describes p2p }
}`;
  const factsOf = async (drawing = DRAWING, department = DEPARTMENT) => {
    const { model, stepSequences, diagnostics } = await compile(
      fileSet({
        "catalog/org.c4v": `company muster "Muster GmbH" { }`,
        "departments/einkauf/einkauf.c4v": department,
        "departments/einkauf/p2p.bpmn": drawing,
      }),
    );
    expect(diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
    const document = model.elements["document:einkauf.ganz"];
    if (document?.kind !== "document") throw new Error("no document");
    return documentFacts(model, stepSequences, document);
  };
  const EINKAEUFER = { fact: "performer", key: "role:einkauf.einkaeufer", name: "Einkäufer/in" };

  test("a drawn task without a step is one of them, with its name and the role of its lane", async () => {
    expect(await factsOf()).toEqual([
      {
        target: "process:p2p",
        parts: [
          {
            step: "bestellen",
            facts: [{ fact: "name", name: "Bestellen" }, EINKAEUFER, { fact: "manual" }],
          },
          { step: "pruefen", facts: [{ fact: "name", name: "Prüfen" }, EINKAEUFER] },
        ],
      },
    ]);
  });

  test("moving a shape in its lane, another order of the flow and a comment change none", async () => {
    const before = await factsOf();
    expect(await factsOf(DRAWING.replace('x="100"', 'x="640"'))).toEqual(before);
    const reversed = DRAWING.replace(
      'sourceRef="S" targetRef="bestellen"',
      'sourceRef="S" targetRef="pruefen"',
    ).replace(
      'sourceRef="bestellen" targetRef="pruefen"',
      'sourceRef="pruefen" targetRef="bestellen"',
    );
    expect(await factsOf(reversed)).toEqual(before);
    expect(
      await factsOf(DRAWING, DEPARTMENT.replace("{ manual }", "{ manual } // geprüft")),
    ).toEqual(before);
  });

  test("a task moved to another lane, renamed in the drawing or declared later changes its facts only", async () => {
    const moved = DRAWING.replace("<bpmn:flowNodeRef>pruefen</bpmn:flowNodeRef>", "").replace(
      '<bpmn:lane id="Lane_L" />',
      '<bpmn:lane id="Lane_L"><bpmn:flowNodeRef>pruefen</bpmn:flowNodeRef></bpmn:lane>',
    );
    const [[first, second] = []] = (await factsOf(moved)).map(({ parts }) => parts);
    const [[bestellen] = []] = (await factsOf()).map(({ parts }) => parts);
    expect(first).toEqual(bestellen);
    expect(second?.facts[1]).toEqual({
      fact: "performer",
      key: "role:einkauf.leiter",
      name: "Leitung",
    });
    const renamed = await factsOf(DRAWING.replace('name="Prüfen"', 'name="Freigeben"'));
    expect(renamed[0]?.parts[1]?.facts[0]).toEqual({ fact: "name", name: "Freigeben" });
    const declared = await factsOf(
      DRAWING,
      DEPARTMENT.replace(
        "step bestellen { manual }",
        "step bestellen { manual }\n    step pruefen { role leiter }",
      ),
    );
    expect(declared[0]?.parts[1]?.facts).toEqual([
      { fact: "name", name: "Prüfen" },
      { fact: "performer", key: "role:einkauf.leiter", name: "Leitung" },
    ]);
  });
});
