import { readdirSync, readFileSync } from "node:fs";
import type { DataKey, EditOperation, OrgKey, SetMaintainedBy } from "@c4visual/model";
import { beforeAll, describe, expect, test } from "vitest";
import {
  buildPartialModels,
  createWorkspaceEdit,
  isEditFailure,
  type LinkedWorkspace,
  linkWorkspace,
  planOperation,
} from "../src/index.js";
import { roundTrip, roundTripFile, type SyncPlan } from "./edit-helpers.js";
import { link } from "./link-helpers.js";

// `setMaintainedBy` (ADR-0026): one department in one group's `maintainedBy`.

/** A plan of one or more operations, each planned on its own; throws on a failure. */
function planned(...operations: EditOperation[]): SyncPlan {
  return (linked) => {
    const plans = operations.map((operation) => {
      const result = planOperation(linked, operation);
      if (isEditFailure(result)) {
        throw new Error(`${operation.op}: ${result.reason} ${JSON.stringify(result.params)}`);
      }
      return result;
    });
    return createWorkspaceEdit({ files: plans.flatMap((plan) => plan.files) });
  };
}

function maintained(group: DataKey, department: OrgKey, maintains = true): SetMaintainedBy {
  return { op: "setMaintainedBy", group, department, maintains };
}

/** The `maintainedBy` of every master-data object and group (of `file`), by key. */
function maintainedByOf(linked: LinkedWorkspace, file?: string): Record<string, readonly string[]> {
  const result: Record<string, readonly string[]> = {};
  for (const partial of buildPartialModels(linked)) {
    if (file !== undefined && partial.file !== file) continue;
    for (const element of partial.elements) {
      if (element.kind === "masterData" || element.kind === "attributeGroup") {
        result[element.key] = element.maintainedBy;
      }
    }
  }
  return result;
}

const MD = "catalog/masterdata.c4v";
const ORG = "catalog/organization.c4v";
const DEPARTMENTS = [
  'company muster "Muster" {}',
  'department vertrieb "Vertrieb" {}',
  'department einkauf "Einkauf" {}',
  'department produktion "Produktion" {}',
  "",
].join("\n");
const SYSTEMS = "catalog/systems.c4v";
const SYSTEM_TEXT = 'system erp "ERP" {}\nsystem crm "CRM" {}\n';

/** The master-data file beside the org and the systems. */
function withCatalog(text: string): Record<string, string> {
  return { [MD]: text, [ORG]: DEPARTMENTS, [SYSTEMS]: SYSTEM_TEXT };
}

/** `roundTrip` of the operations on `catalog/masterdata.c4v`; its text after them. */
async function onMasterData(text: string, ...operations: SetMaintainedBy[]): Promise<string> {
  const result = await roundTrip(withCatalog(text), planned(...operations));
  return result.files[MD] ?? "";
}

async function plan(text: string, operation: SetMaintainedBy) {
  return planOperation(await link(withCatalog(text)), operation);
}

describe("setMaintainedBy: add", () => {
  test("joins the group's maintainedBy with the author's separator, keeping its comment", async () => {
    const text = [
      'masterData kunde "Kunde" {',
      '  group kontakt "Kontakt" {',
      "    leading crm",
      "    maintainedBy vertrieb,einkauf // Pflege",
      "  }",
      "}",
      "",
    ].join("\n");
    expect(await onMasterData(text, maintained("data:kunde.kontakt", "org:produktion"))).toBe(
      text.replace("vertrieb,einkauf //", "vertrieb,einkauf,produktion //"),
    );
  });

  test("adds the statement after leading, before consumers or attributes, else last", async () => {
    const text = [
      'masterData kunde "Kunde" {',
      '  group kontakt "Kontakt" {',
      "    consumers erp",
      "    leading crm",
      '    attributes "Name"',
      "  }",
      '  group konditionen "Konditionen" {',
      "    consumers crm",
      '    attributes "Rabatt"',
      "  }",
      '  group extra "Extra" {',
      '    description "Ohne Gruppenangaben"',
      "  }",
      "}",
      "",
    ].join("\n");
    const after = await onMasterData(
      text,
      maintained("data:kunde.kontakt", "org:vertrieb"),
      maintained("data:kunde.konditionen", "org:vertrieb"),
      maintained("data:kunde.extra", "org:einkauf"),
    );
    expect(after).toBe(
      [
        'masterData kunde "Kunde" {',
        '  group kontakt "Kontakt" {',
        "    consumers erp",
        "    leading crm",
        "    maintainedBy vertrieb",
        '    attributes "Name"',
        "  }",
        '  group konditionen "Konditionen" {',
        "    maintainedBy vertrieb",
        "    consumers crm",
        '    attributes "Rabatt"',
        "  }",
        '  group extra "Extra" {',
        '    description "Ohne Gruppenangaben"',
        "    maintainedBy einkauf",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("an implicit group: the object's statements; empty, one-line and brace-less blocks", async () => {
    const text = [
      'masterData arbeitsplan "Arbeitsplan" {',
      '  description "Arbeitsgänge"',
      "  leading erp",
      "  consumers crm",
      "}",
      'masterData leer "Leer" {}',
      'masterData kurz "Kurz" { leading erp }',
      'masterData mit "Mit Gruppe" {',
      '  group nur "Nur"',
      "}",
      "",
    ].join("\n");
    const after = await onMasterData(
      text,
      maintained("data:arbeitsplan", "org:produktion"),
      maintained("data:leer", "org:einkauf"),
      maintained("data:kurz", "org:einkauf"),
      maintained("data:mit.nur", "org:vertrieb"),
    );
    expect(after).toBe(
      [
        'masterData arbeitsplan "Arbeitsplan" {',
        '  description "Arbeitsgänge"',
        "  leading erp",
        "  maintainedBy produktion",
        "  consumers crm",
        "}",
        'masterData leer "Leer" { maintainedBy einkauf }',
        'masterData kurz "Kurz" { leading erp maintainedBy einkauf }',
        'masterData mit "Mit Gruppe" {',
        '  group nur "Nur" {',
        "    maintainedBy vertrieb",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("is idempotent: a department listed in any maintainedBy plans no edit", async () => {
    const text = [
      'masterData lieferant "Lieferant" {',
      "  leading erp",
      "  maintainedBy vertrieb",
      "  maintainedBy einkauf",
      "}",
      "",
    ].join("\n");
    expect(await plan(text, maintained("data:lieferant", "org:einkauf"))).toEqual(
      createWorkspaceEdit(),
    );
  });
});

describe("setMaintainedBy: remove", () => {
  test("removes the item with its separator, or the statement with its comment", async () => {
    const text = [
      'masterData kunde "Kunde" {',
      '  group kontakt "Kontakt" {',
      "    leading crm",
      "    maintainedBy vertrieb, einkauf, produktion",
      "  }",
      '  group konditionen "Konditionen" {',
      "    leading erp",
      "    maintainedBy vertrieb // nur Vertrieb",
      "    consumers crm",
      "  }",
      "}",
      "",
    ].join("\n");
    const after = await onMasterData(
      text,
      maintained("data:kunde.kontakt", "org:einkauf", false),
      maintained("data:kunde.konditionen", "org:vertrieb", false),
    );
    expect(after).toBe(
      [
        'masterData kunde "Kunde" {',
        '  group kontakt "Kontakt" {',
        "    leading crm",
        "    maintainedBy vertrieb, produktion",
        "  }",
        '  group konditionen "Konditionen" {',
        "    leading erp",
        "    consumers crm",
        "  }",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("removes the department from every maintainedBy of the group, nothing else", async () => {
    const text = [
      'masterData lieferant "Lieferant" {',
      "  leading erp",
      "  maintainedBy einkauf",
      "  maintainedBy vertrieb, einkauf",
      "  consumers crm",
      "}",
      'masterData kunde "Kunde" {',
      "  leading crm",
      "  maintainedBy einkauf",
      "}",
      "",
    ].join("\n");
    expect(await onMasterData(text, maintained("data:lieferant", "org:einkauf", false))).toBe(
      [
        'masterData lieferant "Lieferant" {',
        "  leading erp",
        "  maintainedBy vertrieb",
        "  consumers crm",
        "}",
        'masterData kunde "Kunde" {',
        "  leading crm",
        "  maintainedBy einkauf",
        "}",
        "",
      ].join("\n"),
    );
  });

  test("is idempotent: a department not listed plans no edit", async () => {
    const text = 'masterData kunde "Kunde" {\n  leading crm\n  maintainedBy vertrieb\n}\n';
    expect(await plan(text, maintained("data:kunde", "org:einkauf", false))).toEqual(
      createWorkspaceEdit(),
    );
    const bare = 'masterData kunde "Kunde" {\n  leading crm\n}\n';
    expect(await plan(bare, maintained("data:kunde", "org:einkauf", false))).toEqual(
      createWorkspaceEdit(),
    );
  });

  test("a department declared in its folder: removed and added back", async () => {
    const files = {
      ...withCatalog('masterData kunde "Kunde" {\n  leading crm\n  maintainedBy vertrieb, qs\n}\n'),
      "departments/qs/qs.c4v": 'department qs "QS" {}\n',
    };
    const removed = await roundTrip(files, planned(maintained("data:kunde", "org:qs", false)));
    expect(removed.files[MD]).toBe(
      'masterData kunde "Kunde" {\n  leading crm\n  maintainedBy vertrieb\n}\n',
    );
    const added = await roundTrip(removed.files, planned(maintained("data:kunde", "org:qs")));
    expect(added.files).toEqual(files);
  });
});

describe("setMaintainedBy: refusals", () => {
  const text = [
    'masterData material "Material" {',
    '  group dispo "Dispo" {',
    "    leading erp",
    "  }",
    "}",
    'transactionData auftrag "Auftrag"',
    "",
  ].join("\n");

  test("not_found for an undeclared group or department", async () => {
    expect(await plan(text, maintained("data:material.vertrieb", "org:vertrieb"))).toEqual({
      reason: "not_found",
      params: { element: "data:material.vertrieb" },
    });
    expect(await plan(text, maintained("data:material.dispo", "org:qs"))).toEqual({
      reason: "not_found",
      params: { element: "org:qs" },
    });
  });

  test("wrong_kind for an object with groups, transaction data and other org keys", async () => {
    for (const group of ["data:material", "data:auftrag"] as const) {
      expect(await plan(text, maintained(group, "org:vertrieb"))).toEqual({
        reason: "wrong_kind",
        params: { element: group },
      });
    }
    for (const department of ["org:muster", "org:vertrieb.innendienst"] as const) {
      expect(await plan(text, maintained("data:material.dispo", department, false))).toEqual({
        reason: "wrong_kind",
        params: { element: department },
      });
    }
  });

  test("file_has_errors when a plan edits a file with a syntax error", async () => {
    const broken = 'masterData kunde "Kunde" {\n  leading crm\n  maintainedBy\n}\n';
    expect(await plan(broken, maintained("data:kunde", "org:vertrieb"))).toEqual({
      reason: "file_has_errors",
      params: { file: MD },
    });
    // Nothing to remove: the plan edits no file.
    expect(await plan(broken, maintained("data:kunde", "org:vertrieb", false))).toEqual(
      createWorkspaceEdit(),
    );
  });
});

test("a department's local masterData: written like a catalog group", async () => {
  const file = "departments/vertrieb/vertrieb.c4v";
  const text = [
    'department vertrieb "Vertrieb" {',
    '  local masterData preise "Preisliste" {',
    "    leading crm",
    "  }",
    "}",
    "",
  ].join("\n");
  const after = await roundTripFile(
    file,
    text,
    planned(maintained("data:vertrieb.preise", "org:vertrieb")),
  );
  expect(after).toBe(
    text.replace("    leading crm\n", "    leading crm\n    maintainedBy vertrieb\n"),
  );
});

describe("examples/muster-fertigung: catalog/masterdata.c4v", () => {
  const workspace = new URL("../../../examples/muster-fertigung/", import.meta.url);
  const sources: Record<string, string> = Object.fromEntries(
    readdirSync(workspace, { recursive: true, encoding: "utf8" })
      .map((name) => name.replaceAll("\\", "/"))
      .filter((name) => name.endsWith(".c4v"))
      .sort()
      .map((name) => [name, readFileSync(new URL(name, workspace), "utf8")]),
  );
  // Linked in `beforeAll`: a link at collection time would fail the whole file, outside
  // every test and hook timeout.
  let example: LinkedWorkspace;
  let before: Record<string, readonly string[]> = {};
  /** Every group of the file: its attribute groups and the objects without groups. */
  let groups: DataKey[] = [];
  /** The groups with exactly one maintainer (their removals do not touch each other). */
  let single: DataKey[] = [];
  beforeAll(async () => {
    example = await linkWorkspace(Object.entries(sources));
    before = maintainedByOf(example, MD);
    groups = Object.keys(before).filter(
      (key) => !Object.keys(before).some((other) => other.startsWith(`${key}.`)),
    ) as DataKey[];
    single = groups.filter((group) => before[group]?.length === 1);
  });

  test("has explicit and implicit groups", () => {
    expect(groups).toContain("data:kunde.kontakt");
    expect(groups).toContain("data:arbeitsplan");
    expect(groups).not.toContain("data:material");
  });

  test("Vertrieb records that it maintains Kontaktdaten: no edit, it does already", () => {
    expect(planOperation(example, maintained("data:kunde.kontakt", "org:vertrieb"))).toEqual(
      createWorkspaceEdit(),
    );
  });

  test("every group: one more department, then removed again restores the file", async () => {
    const extra = (group: DataKey): OrgKey =>
      (before[group] ?? []).includes("org:logistik") ? "org:it" : "org:logistik";
    const added = await roundTrip(
      sources,
      planned(...groups.map((group) => maintained(group, extra(group)))),
      { linked: example },
    );
    expect(added.edit.files.map(({ file }) => file)).toEqual([MD]);
    const after = maintainedByOf(added.linked, MD);
    for (const group of groups) {
      expect(after[group], group).toEqual([...(before[group] ?? []), extra(group)]);
    }
    expect(added.files[MD]).toContain("  maintainedBy produktion, logistik\n  consumers mes");

    const removed = await roundTrip(
      added.files,
      planned(...groups.map((group) => maintained(group, extra(group), false))),
    );
    expect(removed.files).toEqual(sources);
  });

  test("every group with one maintainer: removed, then added again restores the file", async () => {
    expect(single.length).toBeGreaterThanOrEqual(8);
    const operations = single.map((group) =>
      maintained(group, before[group]?.[0] as OrgKey, false),
    );
    const removed = await roundTrip(sources, planned(...operations), { linked: example });
    const cleared = maintainedByOf(removed.linked, MD);
    for (const group of single) expect(cleared[group], group).toEqual([]);

    const restored = await roundTrip(
      removed.files,
      planned(...operations.map((operation) => ({ ...operation, maintains: true }))),
    );
    // The example writes `maintainedBy` right after `leading`, where the planner puts it.
    expect(maintainedByOf(restored.linked, MD)).toEqual(before);
    expect(restored.files).toEqual(sources);
  });
});
