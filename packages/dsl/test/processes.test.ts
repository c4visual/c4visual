import { describe, expect, test } from "vitest";
import { ast } from "../src/index.js";
import { parse, parseOne, refs, statement } from "./helpers.js";

/** Parses one department and returns its only process. */
function parseProcess(text: string): ast.Process {
  const department = parseOne(`department d "D" {\n${text}\n}`, ast.isDepartment);
  expect(department.processes).toHaveLength(1);
  const [process] = department.processes;
  if (process === undefined) throw new Error("no process");
  return process;
}

describe("process with BPMN (spec §13)", () => {
  const o2c = parseProcess(
    `process o2c "Order-to-Cash" {
      description """
        Von der Kundenanfrage bis zur Rechnung.
        """
      category core
      bpmn "processes/order-to-cash.bpmn"
      capabilities angebotserstellung, auftragsabwicklung

      lane Lane_Innendienst { role innendienst }
      lane Lane_Versand { role logistik.versand }
      lane Lane_Kunde { actor kunde }
      lane "sid-77AB" { department logistik }

      step Task_Auftrag {
        system erp.vertrieb
        reads angebot, kunde
        writes kundenauftrag
      }
      step "sid-4F2A-91C3" { system wms }
      step Task_Leer
    }`,
  );

  test("process statements", () => {
    expect([o2c.name, o2c.displayName]).toEqual(["o2c", "Order-to-Cash"]);
    expect(statement(o2c, ast.isDescriptionStatement).value).toBe(
      "Von der Kundenanfrage bis zur Rechnung.",
    );
    expect(statement(o2c, ast.isCategoryStatement).value).toBe("core");
    expect(statement(o2c, ast.isBpmnStatement).value).toBe("processes/order-to-cash.bpmn");
    expect(refs(statement(o2c, ast.isCapabilitiesStatement).targets)).toEqual([
      "angebotserstellung",
      "auftragsabwicklung",
    ]);
  });

  test("lanes reference a BPMN id and have exactly one role, actor or department", () => {
    expect(
      o2c.lanes.map((lane) => [lane.name, lane.performer.$type, lane.performer.target.$refText]),
    ).toEqual([
      ["Lane_Innendienst", "RoleStatement", "innendienst"],
      ["Lane_Versand", "RoleStatement", "logistik.versand"],
      ["Lane_Kunde", "ActorStatement", "kunde"],
      ["sid-77AB", "DepartmentStatement", "logistik"],
    ]);
  });

  test("steps reference a BPMN id, as identifier or string, with an optional block", () => {
    expect(o2c.steps.map((step) => [step.name, step.displayName, step.statements.length])).toEqual([
      ["Task_Auftrag", undefined, 3],
      ["sid-4F2A-91C3", undefined, 1],
      ["Task_Leer", undefined, 0],
    ]);
    const [auftrag] = o2c.steps;
    if (auftrag === undefined) throw new Error("no step");
    expect(statement(auftrag, ast.isSystemStatement).target.$refText).toBe("erp.vertrieb");
    expect(refs(statement(auftrag, ast.isReadsStatement).targets)).toEqual(["angebot", "kunde"]);
    expect(refs(statement(auftrag, ast.isWritesStatement).targets)).toEqual(["kundenauftrag"]);
  });

  test("string BPMN ids are unquoted and keep their escapes", () => {
    const process = parseProcess(`process p "P" { step "a\\"b" step "Task 1" "Erster Schritt" }`);
    expect(process.steps.map((step) => [step.name, step.displayName])).toEqual([
      ['a"b', undefined],
      ["Task 1", "Erster Schritt"],
    ]);
  });
});

describe("process without BPMN (spec §13)", () => {
  const p2p = parseProcess(
    `process p2p "Procure-to-Pay" {
      category core
      capabilities beschaffung

      step bestellen "Bestellung anlegen" {
        system erp.einkauf
        reads lieferant, material
        writes bestellung
        role einkaeufer
      }
      step freigabe "Bestellung freigeben (Unterschrift)" {
        manual
        role einkaeufer
        description "Unterschrift der Einkaufsleitung"
      }
      step versenden "Bestellung an Lieferanten senden" {
        system edi
        reads bestellung
        via erp_edi_bestellung, edi_lieferant_bestellung
      }
      step anrufen "Lieferant anrufen"
    }`,
  );

  test("steps keep their written order and display names", () => {
    expect(p2p.steps.map((step) => [step.name, step.displayName])).toEqual([
      ["bestellen", "Bestellung anlegen"],
      ["freigabe", "Bestellung freigeben (Unterschrift)"],
      ["versenden", "Bestellung an Lieferanten senden"],
      ["anrufen", "Lieferant anrufen"],
    ]);
    expect(p2p.lanes).toEqual([]);
  });

  test("step statements: system, reads, writes, via, role, manual", () => {
    const [bestellen, freigabe, versenden] = p2p.steps;
    if (bestellen === undefined || freigabe === undefined || versenden === undefined) {
      throw new Error("missing steps");
    }
    expect(statement(bestellen, ast.isRoleStatement).target.$refText).toBe("einkaeufer");
    expect(freigabe.statements.map((node) => node.$type)).toEqual([
      "ManualStatement",
      "RoleStatement",
      "DescriptionStatement",
    ]);
    expect(refs(statement(versenden, ast.isViaStatement).targets)).toEqual([
      "erp_edi_bestellung",
      "edi_lieferant_bestellung",
    ]);
  });

  test("a step role may name a role in another department, an actor or a department", () => {
    const process = parseProcess(
      `process p "P" { step a "A" { role logistik.lager } step b "B" { role kunde } }`,
    );
    expect(
      process.steps.map((step) => statement(step, ast.isRoleStatement).target.$refText),
    ).toEqual(["logistik.lager", "kunde"]);
  });

  test("a step calls one process, by its global id (spec 1.5)", () => {
    const process = parseProcess(`process p "P" { step a "A" { system erp calls pruefung } }`);
    const [step] = process.steps;
    if (step === undefined) throw new Error("no step");
    expect(statement(step, ast.isCallsStatement).target.$refText).toBe("pruefung");
  });
});

describe("process syntax errors (spec §13)", () => {
  test("a process needs a display name and a block", () => {
    expect(parse(`department d "D" { process p {} }`).diagnostics).not.toEqual([]);
    expect(parse(`department d "D" { process p "P" }`).diagnostics).not.toEqual([]);
  });

  test("a lane needs exactly one role, actor or department", () => {
    expect(parse(`department d "D" { process p "P" { lane L {} } }`).diagnostics).not.toEqual([]);
    expect(
      parse(`department d "D" { process p "P" { lane L { role a role b } } }`).diagnostics,
    ).not.toEqual([]);
    expect(parse(`department d "D" { process p "P" { lane L } }`).diagnostics).not.toEqual([]);
  });

  test("processes are declared in departments, not at the top level", () => {
    expect(parse(`process p "P" {}`).diagnostics).not.toEqual([]);
  });
});
