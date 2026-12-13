import {
  type AppliedOperations,
  type ApplyResult,
  applyOperations,
  compile,
} from "@c4visual/engine";
import type { Diagnostic, EditOperation, FileSet } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import { composeRenames } from "../src/apply-operations";
import { fileSet, readExample, reordered } from "./helpers";

// `applyOperations` (ADR-0022) on the example workspace: plan, apply and relink each
// operation, apply the extra changes, compile once and diff the findings. The example is compiled
// once per file; every call below links it once and compiles it at most twice, and a test
// runs at most one batch on the example.

const SYSTEMS = "catalog/systems.c4v";
const BPMN = "departments/vertrieb/processes/order-to-cash.bpmn";

const ERP = "Zentrales ERP: Vertrieb, Einkauf, Disposition, Fertigungsaufträge, Finanzbuchhaltung";
const setErp: EditOperation = {
  op: "setDescription",
  element: "element:erp",
  description: "ERP für Vertrieb, Einkauf und Fertigung",
};

let example: FileSet;
let base: Awaited<ReturnType<typeof compile>>;
let applied: AppliedOperations;

beforeAll(async () => {
  example = readExample();
  base = await compile(example);
  applied = ok(await applyOperations(example, [setErp], { base }));
});

function ok(result: ApplyResult): AppliedOperations {
  if (!result.ok) throw new Error(`refused: ${JSON.stringify(result)}`);
  return result;
}

/** The files after the batch: the input with `files` written and `deleted` removed. */
function after(files: FileSet, result: AppliedOperations): FileSet {
  const next = new Map(files);
  for (const path of result.deleted) next.delete(path);
  for (const [path, content] of result.files) next.set(path, content);
  return next;
}

describe("applyOperations", () => {
  test("setDescription changes one line and introduces nothing", async () => {
    expect([...applied.files.keys()]).toEqual([SYSTEMS]);
    expect(applied.deleted).toEqual([]);
    const before = (example.get(SYSTEMS) ?? "").split("\n");
    const lines = (applied.files.get(SYSTEMS) ?? "").split("\n");
    expect(lines).toHaveLength(before.length);
    const changed = lines.flatMap((line, i) => (line === before[i] ? [] : [i]));
    expect(changed).toEqual([4]);
    expect(before[4]).toBe(`  description "${ERP}"`);
    expect(lines[4]).toBe(`  description "${setErp.description}"`);

    expect(applied.introduced).toEqual([]);
    expect(applied.resolved).toEqual([]);
    expect(applied.renamedKeys).toEqual({});
    expect(applied.edits).toHaveLength(1);
    expect(applied.edits[0]?.files.map(({ file }) => file)).toEqual([SYSTEMS]);
    expect(applied.summaries).toEqual([
      {
        op: "setDescription",
        params: { description: setErp.description, element: "element:erp" },
      },
    ]);
    expect(applied.planHash).toMatch(/^[0-9a-f]{64}$/);
    expect(applied.result).toStrictEqual(await compile(after(example, applied)));
    expect(applied.result.model.elements["element:erp"]).toMatchObject({
      description: setErp.description,
    });
  });

  test("is the same with or without base, and whatever the FileSet order", async () => {
    const withoutBase = await applyOperations(reordered(example), [setErp]);
    expect(withoutBase).toStrictEqual(applied);
    expect(JSON.parse(JSON.stringify(applied.result))).toStrictEqual(applied.result);
  });

  test("a refused operation returns its index and changes nothing", async () => {
    const missing: EditOperation = {
      op: "setDescription",
      element: "element:gibt_es_nicht",
      description: "x",
    };
    expect(await applyOperations(example, [setErp, missing], { base })).toStrictEqual({
      ok: false,
      index: 1,
      failure: { reason: "not_found", params: { element: "element:gibt_es_nicht" } },
    });
  });

  test("an extra .bpmn change is included, compiled and hashed", async () => {
    const xml = (example.get(BPMN) ?? "").replace(
      'name="Angebot erstellen"',
      'name="Angebot kalkulieren"',
    );
    const withBpmn = ok(
      await applyOperations(example, [setErp], {
        base,
        extraChanges: { upsert: [{ path: BPMN, content: xml }], delete: [] },
      }),
    );
    expect([...withBpmn.files]).toEqual([
      [SYSTEMS, applied.files.get(SYSTEMS)],
      [BPMN, xml],
    ]);
    expect(withBpmn.edits).toStrictEqual(applied.edits);
    expect(withBpmn.planHash).not.toBe(applied.planHash);
    expect(withBpmn.introduced).toEqual([]);
    expect(withBpmn.result).toStrictEqual(await compile(after(example, withBpmn)));
    const o2c = withBpmn.result.model.elements["process:o2c"];
    expect(o2c?.kind === "process" && o2c.steps.find(({ id }) => id === "Task_Angebot")?.name).toBe(
      "Angebot kalkulieren",
    );
  });

  test("explicit addProcess step ids match a supplied BPMN draft exactly", async () => {
    const path = "departments/vertrieb/processes/interview.bpmn";
    const department = "departments/vertrieb/vertrieb.c4v";
    const files = fileSet({ [department]: 'department vertrieb "Vertrieb" {\n}\n' });
    const xml = `<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D" targetNamespace="urn:test">
      <bpmn:process id="P">
        <bpmn:startEvent id="Start" />
        <bpmn:task id="Task_Request" name="Anfrage" />
        <bpmn:task id="Task_Approve" name="Freigabe" />
        <bpmn:endEvent id="End" />
        <bpmn:sequenceFlow id="F1" sourceRef="Start" targetRef="Task_Request" />
        <bpmn:sequenceFlow id="F2" sourceRef="Task_Request" targetRef="Task_Approve" />
        <bpmn:sequenceFlow id="F3" sourceRef="Task_Approve" targetRef="End" />
      </bpmn:process>
    </bpmn:definitions>`;
    const result = ok(
      await applyOperations(
        files,
        [
          {
            op: "addProcess",
            department: "org:vertrieb",
            name: "Interview",
            bpmn: path,
            steps: [
              { name: "Anfrage aufnehmen", id: "Task_Request" },
              { name: "Freigeben", id: "Task_Approve" },
            ],
          },
        ],
        { extraChanges: { upsert: [{ path, content: xml }], delete: [] } },
      ),
    );
    const process = result.result.model.elements["process:interview"];
    expect(process?.kind === "process" && process.steps.map(({ id }) => id)).toEqual([
      "Task_Request",
      "Task_Approve",
    ]);
    expect(result.files.get(department)).toContain('step Task_Request "Anfrage aufnehmen"');
    expect(result.files.get(department)).toContain('step Task_Approve "Freigeben"');
    expect(result.files.get(path)).toBe(xml);
    expect(result.introduced.filter(({ severity }) => severity === "error")).toEqual([]);
    expect(result.result.diagnostics.map(({ code }) => code)).not.toContain("C4V-PR-002");
    expect(result.result.bpmnCoverage).toMatchObject([
      { process: "process:interview", mapped: ["Task_Request", "Task_Approve"], total: 2 },
    ]);
  });

  test("an interview's addProcess is planned as given: a stored intent replays to its plan (#420)", async () => {
    const operation: EditOperation = {
      op: "addProcess",
      department: "org:vertrieb",
      name: "Vor dem Update",
      steps: [{ name: "Anfrage aufnehmen" }],
    };
    const options = { base, interview: { department: "org:vertrieb" as const } };
    const before = ok(await applyOperations(example, [operation], options));
    const process = before.result.model.elements["process:vor_dem_update"];
    expect(process?.kind === "process" && process.properties.review_status).toBeUndefined();
    const drafted = ok(
      await applyOperations(example, [{ ...operation, reviewStatus: "draft" }], options),
    );
    const draft = drafted.result.model.elements["process:vor_dem_update"];
    expect(draft?.kind === "process" && draft.properties.review_status).toBe("draft");
  });

  test("each operation is planned on the files the ones before left", async () => {
    const again: EditOperation = { ...setErp, description: "Zweite Fassung" };
    const twice = ok(await applyOperations(example, [setErp, again], { base }));
    expect([...twice.files.keys()]).toEqual([SYSTEMS]);
    expect(twice.files.get(SYSTEMS)).toBe(
      example.get(SYSTEMS)?.replace(`"${ERP}"`, '"Zweite Fassung"'),
    );
    expect(twice.edits).toHaveLength(2);
    expect(twice.summaries.map(({ op }) => op)).toEqual(["setDescription", "setDescription"]);
  });

  test("setting the old text back leaves no change at all", async () => {
    // One system instead of the example: a test runs at most one batch on the example.
    const small = fileSet({ [SYSTEMS]: 'system erp "ERP" {\n  description "alt"\n}\n' });
    const smallBase = await compile(small);
    const back: EditOperation = { ...setErp, description: "alt" };
    const unchanged = ok(await applyOperations(small, [setErp, back], { base: smallBase }));
    expect(unchanged.edits).toHaveLength(2);
    expect(unchanged.files.size).toBe(0);
    expect(unchanged.deleted).toEqual([]);
    expect(unchanged.result).toStrictEqual(smallBase);
    expect(unchanged.planHash).not.toBe(applied.planHash);
  });

  test("a hand-off answered the other way in a one-line process is replaced (#304)", async () => {
    const path = "departments/d/d.c4v";
    const department = (body: string) =>
      `department d "D" {\n  process p "P" {${body}}\n  process q "Q" {}\n}\n`;
    const small = fileSet({ [path]: department("") });
    const hint = { process: "process:p", followUp: "process:q" } as const;
    const batch = (operations: readonly EditOperation[]) => applyOperations(small, operations);
    const declined = ok(
      await batch([
        { op: "addFollowUp", ...hint },
        { op: "declineHandOff", ...hint },
      ]),
    );
    expect(declined.files.get(path)).toBe(department(" notTriggers q "));
    const added = ok(
      await batch([
        { op: "declineHandOff", ...hint },
        { op: "addFollowUp", ...hint },
      ]),
    );
    expect(added.files.get(path)).toBe(department(" triggers q "));
  });
});

describe("applyOperations: a local interface for the o2c Medienbruch", () => {
  // The example's C4V-PR-003: `angebot` passes from crm (Task_Angebot) to erp.vertrieb
  // (Task_Auftrag) without an interface. Vertrieb documents the handover as a local interface.
  const handover = (protocol: string): EditOperation => ({
    op: "addLocalInterface",
    department: "org:vertrieb",
    name: "Angebote ins ERP",
    id: "crm_erp_angebot",
    source: "element:crm",
    target: "element:erp",
    protocol,
    carries: ["data:angebot"],
  });
  const KEY = "interface:vertrieb.crm_erp_angebot";
  const codes = (diagnostics: readonly Diagnostic[]) =>
    diagnostics.map(({ code, target }) => `${code} ${target}`);
  const pr003 = (diagnostics: readonly Diagnostic[]) =>
    diagnostics.filter(({ code }) => code === "C4V-PR-003");

  test("protocol api resolves C4V-PR-003 and introduces only C4V-LOC-001", async () => {
    expect(pr003(base.diagnostics)).toHaveLength(1);
    const result = ok(await applyOperations(example, [handover("api")], { base }));
    expect([...result.files.keys()]).toEqual(["departments/vertrieb/vertrieb.c4v"]);
    expect(codes(result.resolved)).toEqual(["C4V-PR-003 process:o2c"]);
    expect(codes(result.introduced)).toEqual([`C4V-LOC-001 ${KEY}`]);
    expect(pr003(result.result.diagnostics)).toEqual([]);
  });

  test("protocol manual keeps C4V-PR-003, naming the interface, and adds C4V-IF-002", async () => {
    const result = ok(await applyOperations(example, [handover("manual")], { base }));
    expect(codes(result.resolved)).toEqual([]);
    expect(codes(result.introduced).sort()).toEqual([`C4V-IF-002 ${KEY}`, `C4V-LOC-001 ${KEY}`]);
    const [kept] = pr003(result.result.diagnostics);
    expect(kept?.params).toMatchObject({ data: "data:angebot", manualInterfaces: [KEY] });
    expect(pr003(base.diagnostics)[0]?.params).not.toHaveProperty("manualInterfaces");
  });
});

describe("applyOperations: promoting the einkauf spreadsheet and its manual interface", () => {
  // Both locals go to the catalog in one batch. Their own findings move with them to the catalog
  // files: the gate only sees C4V-LOC-001 resolved, the interface's C4V-IF-002 stays inherited.
  const SYSTEM = "element:einkauf.lieferantenbewertung";
  const INTERFACE = "interface:einkauf.erp_bewertung";
  const if002 = (diagnostics: readonly Diagnostic[]) =>
    diagnostics
      .filter(({ code, target }) => code === "C4V-IF-002" && target?.endsWith("erp_bewertung"))
      .map(({ target, source }) => `${target} ${source?.file}`);

  test("resolves only C4V-LOC-001 and introduces nothing", async () => {
    const result = ok(
      await applyOperations(
        example,
        [
          { op: "promoteLocal", local: SYSTEM },
          { op: "promoteLocal", local: INTERFACE },
        ],
        { base },
      ),
    );
    expect(result.renamedKeys).toEqual({
      [SYSTEM]: "element:lieferantenbewertung",
      [INTERFACE]: "interface:erp_bewertung",
    });
    expect(result.introduced).toEqual([]);
    expect(result.resolved.map(({ code, target }) => `${code} ${target}`)).toEqual([
      `C4V-LOC-001 ${SYSTEM}`,
      `C4V-LOC-001 ${INTERFACE}`,
    ]);
    expect(if002(base.diagnostics)).toEqual([`${INTERFACE} departments/einkauf/einkauf.c4v`]);
    expect(if002(result.result.diagnostics)).toEqual([
      "interface:erp_bewertung catalog/interfaces.c4v",
    ]);
  });
});

describe("applyOperations on small workspaces", () => {
  const files = fileSet({
    "catalog/systems.c4v": 'system erp "ERP" {\n  description "alt"\n}\n',
    "departments/einkauf/einkauf.c4v": 'department einkauf "Einkauf" {\n  uses erp\n}\n',
  });

  test("extra changes may delete files and add any workspace file", async () => {
    const result = ok(
      await applyOperations(files, [], {
        extraChanges: {
          upsert: [
            {
              path: "departments/einkauf/more.c4v",
              content: "department einkauf {\n  uses crm\n}\n",
            },
          ],
          delete: ["catalog/systems.c4v", "catalog/missing.c4v"],
        },
      }),
    );
    expect(result.deleted).toEqual(["catalog/systems.c4v"]);
    expect([...result.files.keys()]).toEqual(["departments/einkauf/more.c4v"]);
    expect(result.edits).toEqual([]);
    expect(result.summaries).toEqual([]);
    expect(result.result).toStrictEqual(await compile(after(files, result)));
    expect(result.introduced.map(({ code }) => code)).toContain("C4V-REF-001");
  });

  test("a path both upserted and deleted in the extra changes rejects the call", async () => {
    const path = "catalog/systems.c4v";
    await expect(
      applyOperations(files, [], {
        extraChanges: { upsert: [{ path, content: "" }], delete: [path] },
      }),
    ).rejects.toThrow(`${path} is both upserted and deleted`);
  });

  test("an extra change of a path an operation plans rejects the call", async () => {
    const path = "catalog/systems.c4v";
    const operation: EditOperation = {
      op: "setDescription",
      element: "element:erp",
      description: "neu",
    };
    const message = `${path} is planned by operation 0 and changed by extraChanges`;
    await expect(
      applyOperations(files, [operation], {
        extraChanges: { upsert: [{ path, content: "" }], delete: [] },
      }),
    ).rejects.toThrow(message);
    await expect(
      applyOperations(files, [operation], { extraChanges: { upsert: [], delete: [path] } }),
    ).rejects.toThrow(message);
  });

  test("an unsupported dslVersion still plans, and compiles to C4V-FILE-005", async () => {
    const broken = new Map([...files, ["c4visual.json", '{ "dslVersion": "9" }']]);
    const result = ok(
      await applyOperations(broken, [
        { op: "setDescription", element: "element:erp", description: "neu" },
      ]),
    );
    expect([...result.files.keys()]).toEqual(["catalog/systems.c4v"]);
    expect(result.result).toStrictEqual(await compile(after(broken, result)));
    expect(result.result.diagnostics.map(({ code }) => code)).toEqual(["C4V-FILE-005"]);
    expect(result.introduced).toEqual([]);
  });
});

describe("composeRenames", () => {
  const input = new Set(["element:a", "element:a.x", "element:d", "element:t"]);

  test("maps input keys to where later operations take them", () => {
    expect(composeRenames({}, {}, input)).toEqual({});
    expect(composeRenames({ "element:a": "element:b" }, {}, input)).toEqual({
      "element:a": "element:b",
    });
    expect(
      composeRenames(
        { "element:a": "element:b", "element:a.x": "element:b.x" },
        { "element:b": "element:c", "element:b.x": "element:c.x", "element:d": "element:e" },
        input,
      ),
    ).toEqual({
      "element:a": "element:c",
      "element:a.x": "element:c.x",
      "element:d": "element:e",
    });
  });

  test("a map into an existing key, then a rename of that key, renames both", () => {
    expect(
      composeRenames({ "element:a": "element:t" }, { "element:t": "element:u" }, input),
    ).toEqual({ "element:a": "element:u", "element:t": "element:u" });
  });

  test("drops a key renamed back and keys the input did not have under that name", () => {
    expect(
      composeRenames({ "element:a": "element:b" }, { "element:b": "element:a" }, input),
    ).toEqual({});
    // `a` was renamed away: an `a` renamed later is a new element, not the input's `a`.
    expect(
      composeRenames({ "element:a": "element:b" }, { "element:a": "element:z" }, input),
    ).toEqual({ "element:a": "element:b" });
    // Created by an earlier operation, then renamed (e.g. added, then promoted).
    expect(composeRenames({}, { "element:new": "element:n" }, input)).toEqual({});
  });
});
