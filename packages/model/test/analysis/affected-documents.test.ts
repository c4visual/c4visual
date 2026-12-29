// Which documents a change touches and why (#574): one test per reason, and what must not count as one.
import { describe, expect, test } from "vitest";
import {
  type AffectedDocumentReason,
  type AffectedDocumentsOptions,
  affectedDocuments,
  type CompanyModel,
  documentsOfSystemSteps,
  type ModelElement,
  type ModelVersion,
  type StepSequences,
} from "../../src";
import * as b from "../builders";

type Step = NonNullable<b.ProcessOptions["steps"]>[number];

const DRAWN: StepSequences = {
  "process:p2p": {
    order: ["bestellen", "pruefen", "Task_Neu"],
    lanes: {},
    tasks: { bestellen: "Bestellen", pruefen: "Prüfen", Task_Neu: "Ablegen" },
  },
};

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const THIRD = "c".repeat(40);

const p2p = (options: Partial<b.ProcessOptions> = {}, bestellen: Partial<Step> = {}) =>
  b.process("p2p", {
    name: "Purchase-to-Pay",
    department: "einkauf",
    steps: [
      { id: "bestellen", name: "Bestellen", system: "element:erp.mm", ...bestellen },
      { id: "pruefen", name: "Prüfen", system: "element:erp" },
    ],
    ...options,
  });

const instruction = (id: string, step?: string, options: Partial<b.DocumentOptions> = {}) =>
  b.document(`einkauf.${id}`, {
    name: id,
    kind: "work_instruction",
    file: `departments/einkauf/${id}.md`,
    content: OLD,
    describes: [{ target: "process:p2p", ...(step === undefined ? {} : { step }) }],
    ...options,
  });

const guide = (id: string, target: "element:erp" | "element:erp.mm" | "interface:erp_edi") =>
  b.document(id, {
    kind: "system_guide",
    file: "catalog/g.md",
    content: OLD,
    describes: [{ target }],
  });

function version(
  elements: readonly ModelElement[],
  stepSequences: StepSequences = DRAWN,
  settings: Partial<CompanyModel> = {},
): ModelVersion {
  const own = new Set(elements.map(({ key }) => key));
  const common = [
    b.department("einkauf"),
    b.system("erp", { name: "ERP" }),
    b.module("erp.mm", { name: "Materialwirtschaft" }),
    b.system("edi", { name: "EDI" }),
    b.iface("erp_edi", "erp", "edi", { name: "Bestellung an EDI" }),
    p2p(),
  ].filter(({ key }) => !own.has(key));
  return { model: { ...b.model(...common, ...elements), ...settings }, stepSequences };
}

const compare = (before: ModelVersion, after: ModelVersion, options?: AffectedDocumentsOptions) =>
  affectedDocuments(before, after, options);

const reasonsOf = (found: ReturnType<typeof compare>) =>
  Object.fromEntries(
    found.documents.map(({ document, reasons }) => [document, reasons.map(({ reason }) => reason)]),
  );

const factsIn = (reasons: readonly AffectedDocumentReason[]) =>
  reasons.flatMap((reason) =>
    reason.reason === "facts"
      ? reason.changes.flatMap(({ parts }) =>
          parts.map(({ step, state, facts }) => [step, state, ...facts.map(({ fact }) => fact)]),
        )
      : [],
  );

describe("affectedDocuments", () => {
  test("nothing changed: nothing is listed", () => {
    const same = version([instruction("a", "bestellen"), guide("g", "element:erp")]);
    expect(compare(same, same)).toEqual({ documents: [], processes: [] });
  });

  test("a changed step: its document and the one of its process, not the one of another step", () => {
    const documents = [
      instruction("schritt", "bestellen"),
      instruction("anderer", "pruefen"),
      instruction("prozess"),
    ];
    const found = compare(
      version(documents),
      version([...documents, p2p({}, { system: "element:edi" })]),
    );
    expect(reasonsOf(found)).toEqual({
      "document:einkauf.prozess": ["facts"],
      "document:einkauf.schritt": ["facts"],
    });
    const [process, step] = found.documents;
    expect(factsIn(process?.reasons ?? [])).toEqual([["bestellen", "changed", "system"]]);
    expect(process?.places).toEqual([{ target: "process:p2p", name: "Purchase-to-Pay" }]);
    expect(step?.places).toEqual([
      { target: "process:p2p", name: "Purchase-to-Pay", step: "bestellen", stepName: "Bestellen" },
    ]);
    expect(step).toMatchObject({ sameText: true, removed: false, department: "org:einkauf" });
  });

  test("a called process whose facts changed: its document", () => {
    const called = (system: `element:${string}`) =>
      b.process("wareneingang", {
        name: "Wareneingang",
        department: "einkauf",
        steps: [{ id: "buchen", name: "Buchen", system }],
      });
    const documents = [
      p2p({}, { calls: "process:wareneingang" }),
      instruction("we", undefined, { describes: [{ target: "process:wareneingang" }] }),
    ];
    const found = compare(
      version([...documents, called("element:erp")]),
      version([...documents, called("element:edi")]),
    );
    expect(reasonsOf(found)).toEqual({ "document:einkauf.we": ["facts"] });
    expect(found.processes.map(({ process }) => process)).toEqual(["process:wareneingang"]);
  });

  test("a removed step, also when its describes line went in the same save", () => {
    const without = p2p({ steps: [{ id: "pruefen", name: "Prüfen", system: "element:erp" }] });
    const drawn: StepSequences = {
      "process:p2p": { order: ["pruefen"], lanes: {}, tasks: { pruefen: "Prüfen" } },
    };
    const before = version([instruction("a", "bestellen"), instruction("b", "bestellen")]);
    const after = version(
      [without, instruction("a", "bestellen"), instruction("b", "bestellen", { describes: [] })],
      drawn,
    );
    const found = compare(before, after);
    expect(reasonsOf(found)).toEqual({
      "document:einkauf.a": ["facts"],
      "document:einkauf.b": ["facts"],
    });
    for (const { reasons, places } of found.documents) {
      expect(factsIn(reasons)).toEqual([["bestellen", "gone"]]);
      expect(places[0]).toMatchObject({ step: "bestellen", stepName: "Bestellen" });
    }
  });

  test("a renamed process, system and document touch nothing", () => {
    const before = version([instruction("a", "bestellen"), guide("g", "element:erp")]);
    const renamedKeys = {
      "process:p2p": "process:einkaufen",
      "document:einkauf.a": "document:einkauf.neu",
      "element:edi": "element:edi_neu",
    } as const;
    const { "process:p2p": process, "element:edi": edi, ...rest } = before.model.elements;
    const moved = [
      { ...process, id: "einkaufen", key: "process:einkaufen" },
      { ...edi, id: "edi_neu", key: "element:edi_neu" },
      {
        ...instruction("neu", "bestellen", {
          name: "a",
          file: "departments/einkauf/a.md",
          describes: [{ target: "process:einkaufen", step: "bestellen" }],
        }),
      },
      { ...before.model.elements["interface:erp_edi"], target: "element:edi_neu" },
    ] as ModelElement[];
    const elements = Object.values(rest).filter(
      (element) => element?.id !== "a" && element?.key !== "interface:erp_edi",
    );
    const after: ModelVersion = {
      model: b.model(...(elements as ModelElement[]), ...moved),
      stepSequences: { "process:einkaufen": DRAWN["process:p2p"] as StepSequences["process:p2p"] },
    };
    expect(compare(before, after, { renamedKeys })).toEqual({ documents: [], processes: [] });
    // Without the record of it, the one is gone and the other is new.
    expect(reasonsOf(compare(before, after))).toMatchObject({
      "document:einkauf.neu": ["added"],
      "document:einkauf.a": ["removed"],
    });
  });

  describe("renames as the comparison follows them", () => {
    const named = (id: string, name: string) =>
      b.process(id, { name, department: "einkauf", steps: [{ id: "s", name: `Schritt ${name}` }] });
    const about = (id: string, process: string) =>
      instruction(id, "s", { describes: [{ target: `process:${process}`, step: "s" }] });
    const of = (...elements: ModelElement[]) => version(elements, {});

    test("a chain: the key one process gave up is another's now", () => {
      const before = of(named("x", "X"), named("b", "B"), about("dx", "x"), about("db", "b"));
      const after = of(named("a", "X"), named("x", "B"), about("dx", "a"), about("db", "x"));
      const renamedKeys = { "process:x": "process:a", "process:b": "process:x" } as const;
      expect(compare(before, after, { renamedKeys })).toEqual({ documents: [], processes: [] });
    });

    test("a key that a new process took after the rename", () => {
      const before = of(named("a", "A"), about("d", "a"));
      const after = of(named("b", "A"), named("a", "Neu"), about("d", "b"));
      const found = compare(before, after, { renamedKeys: { "process:a": "process:b" } });
      expect(found.documents).toEqual([]);
      expect(found.processes).toMatchObject([{ process: "process:a", change: "added" }]);
    });

    test("two processes that became one: one was it, and the other's document rests on it now", () => {
      const before = of(named("a", "A"), named("b", "A"), about("da", "a"), about("db", "b"));
      const after = of(named("c", "A"), about("da", "c"), about("db", "c"));
      const renamedKeys = { "process:a": "process:c", "process:b": "process:c" } as const;
      expect(compare(before, after, { renamedKeys })).toEqual({ documents: [], processes: [] });
    });

    test("a target that was there before is no rename", () => {
      const before = of(named("a", "A"), named("b", "B"), about("d", "a"));
      const after = of(named("b", "B"), about("d", "b"));
      const found = compare(before, after, { renamedKeys: { "process:a": "process:b" } });
      expect(reasonsOf(found)).toEqual({ "document:einkauf.d": ["facts"] });
      expect(found.processes).toEqual([]);
    });
  });

  test("a drawing that was only moved, and another order of the steps, touch nothing", () => {
    const documents = [instruction("a", "bestellen"), instruction("b")];
    const [first, second] = p2p().steps;
    const turned = { ...p2p(), steps: [second, first] } as ModelElement;
    const drawn = {
      "process:p2p": {
        ...(DRAWN["process:p2p"] as StepSequences["process:p2p"]),
        order: ["pruefen", "Task_Neu", "bestellen"],
      },
    };
    expect(compare(version(documents), version([...documents, turned], drawn))).toEqual({
      documents: [],
      processes: [],
    });
  });

  test("a drawn task without a step that got another name", () => {
    const documents = [instruction("a", "Task_Neu")];
    const drawn = {
      "process:p2p": {
        ...(DRAWN["process:p2p"] as StepSequences["process:p2p"]),
        tasks: { bestellen: "Bestellen", pruefen: "Prüfen", Task_Neu: "Scannen" },
      },
    };
    const found = compare(version(documents), version(documents, drawn));
    expect(factsIn(found.documents[0]?.reasons ?? [])).toEqual([["Task_Neu", "changed", "name"]]);
  });

  test("a system: another lifecycle, anything else that changed, and one that is gone", () => {
    const documents = [
      guide("erp_hilfe", "element:erp"),
      guide("mm_hilfe", "element:erp.mm"),
      guide("edi_hilfe", "interface:erp_edi"),
    ];
    const before = version(documents);
    const after = version([
      ...documents,
      b.system("erp", { name: "ERP", properties: { lifecycle: "phase_out" } }),
      b.module("erp.mm", { name: "Materialwirtschaft", description: "Einkauf und Lager" }),
    ]);
    const { "interface:erp_edi": _, ...elements } = after.model.elements;
    const found = compare(before, { ...after, model: { ...after.model, elements } });
    expect(reasonsOf(found)).toEqual({
      "document:edi_hilfe": ["facts"],
      "document:erp_hilfe": ["facts"],
      "document:mm_hilfe": ["element"],
    });
    const [edi, erp, mm] = found.documents;
    expect(edi?.reasons).toMatchObject([{ changes: [{ gone: true }] }]);
    expect(edi?.places).toEqual([{ target: "interface:erp_edi", name: "Bestellung an EDI" }]);
    expect(factsIn(erp?.reasons ?? [])).toEqual([[undefined, "changed", "lifecycle"]]);
    expect(mm?.reasons).toEqual([
      { reason: "element", target: "element:erp.mm", name: "Materialwirtschaft" },
    ]);
  });

  test("a new document, a changed text and a removed one, which comes last", () => {
    const found = compare(
      version([instruction("alt"), instruction("text", "pruefen")]),
      version([instruction("neu"), instruction("text", "pruefen", { content: NEW })]),
    );
    expect(found.documents.map(({ document, removed }) => [document, removed])).toEqual([
      ["document:einkauf.neu", false],
      ["document:einkauf.text", false],
      ["document:einkauf.alt", true],
    ]);
    expect(reasonsOf(found)).toEqual({
      "document:einkauf.neu": ["added"],
      "document:einkauf.text": ["text"],
      "document:einkauf.alt": ["removed"],
    });
    expect(found.documents[1]).toMatchObject({
      sameText: false,
      places: [{ step: "pruefen", stepName: "Prüfen" }],
    });
  });

  test("a text that gave way to a link, and the other way round", () => {
    const { file: _, content: __, ...own } = instruction("text", "pruefen");
    const linked = { ...own, url: "https://dokumente.example/1" } as ModelElement;
    for (const [before, after] of [
      [instruction("text", "pruefen"), linked],
      [linked, instruction("text", "pruefen")],
    ] as const) {
      const found = compare(version([before]), version([after]));
      expect(reasonsOf(found)).toEqual({ "document:einkauf.text": ["text"] });
      expect(found.documents[0]?.sameText).toBe(false);
    }
    expect(compare(version([linked]), version([linked])).documents).toEqual([]);
  });

  test("a text that the branch it left from changed as well", () => {
    const before = version([instruction("beide"), instruction("nur_hier"), instruction("gleich")]);
    const here = version([
      instruction("beide", undefined, { content: NEW }),
      instruction("nur_hier", undefined, { content: NEW }),
      instruction("gleich", undefined, { content: NEW }),
    ]);
    const base = version([
      // The branch renamed it in the meantime.
      instruction("dort", undefined, { content: THIRD }),
      instruction("nur_hier"),
      instruction("gleich", undefined, { content: NEW }),
    ]).model;
    const renamedKeys = { "document:einkauf.beide": "document:einkauf.dort" } as const;
    expect(reasonsOf(compare(before, here, { base: { model: base, renamedKeys } }))).toEqual({
      "document:einkauf.beide": ["text", "base-text"],
      "document:einkauf.gleich": ["text"],
      "document:einkauf.nur_hier": ["text"],
    });
    // One that is gone here: the branch's correction goes with it.
    const without = compare(before, version([instruction("nur_hier"), instruction("gleich")]), {
      base: { model: base, renamedKeys },
    });
    expect(reasonsOf(without)).toEqual({ "document:einkauf.beide": ["removed", "base-text"] });
    // What only the branch changed is no matter of this change.
    expect(compare(before, before, { base: { model: base, renamedKeys } }).documents).toEqual([]);
  });
});

test("a text both sides had changed before the last update: the branch's own is still another one", () => {
  const file = "departments/einkauf/a.md";
  const onBase = version([instruction("a", undefined, { content: THIRD })]);
  const here = version([instruction("a", undefined, { content: NEW })]);
  // The update made the branch's present state the one compared with.
  const reasons = (bothChanged?: ReadonlySet<string>, after = here) =>
    reasonsOf(
      compare(onBase, after, {
        base: { model: onBase.model, ...(bothChanged === undefined ? {} : { bothChanged }) },
      }),
    )["document:einkauf.a"];
  expect(reasons()).toEqual(["text"]);
  expect(reasons(new Set([file]))).toEqual(["text", "base-text"]);
  expect(reasons(new Set([file]), version([]))).toEqual(["removed", "base-text"]);
  expect(reasons(new Set([file]), onBase)).toBeUndefined();
});

test("a text that is missing or cannot be read by now", () => {
  const { content: _, ...unreadable } = instruction("a", "pruefen");
  const found = compare(version([instruction("a", "pruefen")]), version([unreadable]));
  expect(reasonsOf(found)).toEqual({ "document:einkauf.a": ["no-text"] });
  expect(compare(version([unreadable]), version([unreadable])).documents).toEqual([]);
});

test("the name of a department that went with its document", () => {
  const more = b.document("lager.a", { kind: "work_instruction", file: "a.md", content: OLD });
  const { documents } = compare(
    version([b.department("lager", { name: "Lager" }), more]),
    version([]),
  );
  expect(documents).toMatchObject([{ department: "org:lager", departmentName: "Lager" }]);
});

describe("the processes that changed", () => {
  const stream = [b.valueStream("beschaffung"), b.stage("beschaffung.bestellen", 0)];
  const on = { stages: ["beschaffung.bestellen"] };

  test.each(["automatic", "always", "never"] as const)(
    "a missing instruction is told when the setting is „%s“",
    (company) => {
      const settings = { workInstructionWarnings: { company } };
      const { processes } = compare(
        version([...stream, p2p(on)], DRAWN, settings),
        version([...stream, p2p(on, { manual: true })], DRAWN, settings),
      );
      expect(processes).toEqual([
        {
          process: "process:p2p",
          name: "Purchase-to-Pay",
          department: "org:einkauf",
          change: "changed",
          instructionMissing: true,
          testCases: [],
        },
      ]);
    },
  );

  test("not off a value stream, and not with an instruction", () => {
    const changed = p2p({}, { manual: true });
    expect(compare(version([]), version([changed])).processes).toMatchObject([
      { instructionMissing: false },
    ]);
    const documents = [...stream, instruction("a", "pruefen")];
    expect(
      compare(version([...documents, p2p(on)]), version([...documents, p2p(on, { manual: true })]))
        .processes,
    ).toMatchObject([{ instructionMissing: false }]);
  });

  test("one that lacks an instruction only since this change, though its steps are the same", () => {
    const archived = { properties: { lifecycle: "end_of_life" } };
    const now = version([...stream, p2p(on)]);
    for (const before of [
      version([...stream, p2p()]),
      version([...stream, p2p({ ...on, ...archived })]),
      version([...stream, p2p(on), instruction("a", "pruefen")]),
    ]) {
      expect(compare(before, now).processes).toMatchObject([
        { process: "process:p2p", change: "uncovered", instructionMissing: true },
      ]);
    }
    expect(compare(now, now).processes).toEqual([]);
  });

  test("a new process with its test cases, each once; an archived one is none", () => {
    const more = (id: string, lifecycle?: string) =>
      b.process(id, {
        department: "einkauf",
        name: id,
        steps: [{ id: "s", name: "S" }],
        ...(lifecycle === undefined ? {} : { properties: { lifecycle } }),
      });
    const target = "process:neu" as const;
    const { processes } = compare(
      version([]),
      version([
        more("neu"),
        more("alt", "end_of_life"),
        instruction("test", undefined, {
          kind: "test_case",
          describes: [{ target }, { target, step: "s" }],
        }),
        instruction("anleitung", undefined, { describes: [{ target }] }),
      ]),
    );
    expect(processes).toEqual([
      {
        process: "process:neu",
        name: "neu",
        department: "org:einkauf",
        change: "added",
        instructionMissing: false,
        testCases: ["document:einkauf.test"],
      },
    ]);
  });
});

test("documentsOfSystemSteps: the documents of the steps in a system and its modules", () => {
  const { model } = version([
    instruction("bestellen", "bestellen"),
    instruction("pruefen", "pruefen", { kind: "test_case" }),
    instruction("prozess"),
    guide("hilfe", "element:erp"),
  ]);
  const found = (key: `element:${string}`) =>
    documentsOfSystemSteps(model, key).map(({ document, step }) => [document, step]);
  expect(found("element:erp")).toEqual([
    ["document:einkauf.bestellen", "bestellen"],
    ["document:einkauf.pruefen", "pruefen"],
  ]);
  expect(found("element:erp.mm")).toEqual([["document:einkauf.bestellen", "bestellen"]]);
  expect(found("element:edi")).toEqual([]);
  const archived = version([
    p2p({ properties: { lifecycle: "end_of_life" } }),
    instruction("bestellen", "bestellen"),
  ]);
  expect(documentsOfSystemSteps(archived.model, "element:erp")).toEqual([]);
});
