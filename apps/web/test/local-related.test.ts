// The review queue and the promote batch on local elements that depend on each other: a local
// object's own fields are its parts, not references to it (Verweise, the map's rows, the promote's
// related locals), a field's `references` makes its object depend on the referenced local, and
// the promote batch runs each local after the locals it refers to, as the planner plans the
// batch one operation at a time.
import { applyOperations, compile } from "@c4visual/engine";
import type { ElementKey } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import type { LocalReviewItem, LocalReviewQueue } from "../src/features/proposals/local-elements";
import { localReviewQueue } from "../src/features/proposals/local-elements";
import { rewrittenReferences } from "../src/features/proposals/map-local";
import {
  initialPromoteForm,
  promoteOperations,
  relatedLocals,
} from "../src/features/proposals/promote-local";

const SERVICE = [
  'department service "Service" {',
  '  role disponent "Disponent/in" {',
  "    uses ersatzteilanfragen",
  "  }",
  '  local system ersatzteilanfragen "Ersatzteilanfragen.accdb" {',
  "    category database",
  "  }",
  '  local masterData antriebsliste "Antriebsliste (Access)" {',
  "    leading ersatzteilanfragen",
  "  }",
  '  local interface antriebe_fsm ersatzteilanfragen -> fsm "Antriebe an FSM" {',
  "    protocol file",
  "    carries antriebsliste",
  "  }",
  '  local interface antriebe_erp erp -> fsm "Antriebe ins ERP" {',
  "    protocol file",
  "    carries antriebsliste",
  "  }",
  "}",
  "",
].join("\n");

const EINKAUF = [
  'department einkauf "Einkauf" {',
  '  local masterData lieferantenliste "Lieferantenliste" {',
  '    field nr "Nummer" { key }',
  "  }",
  '  local transactionData reklamation "Reklamationen" {',
  '    field nummer "Nummer" { key }',
  '    field lieferant "Lieferant" { references lieferantenliste }',
  "  }",
  "}",
  "",
].join("\n");

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
  ["catalog/systems.c4v", 'system fsm "FSM" {\n  category other\n}\n'],
  ["departments/einkauf/einkauf.c4v", EINKAUF],
  ["departments/service/service.c4v", SERVICE],
]);

const SYSTEM = "element:service.ersatzteilanfragen" as ElementKey;
const DRIVES = "data:service.antriebsliste" as ElementKey;
const EXPORT = "interface:service.antriebe_fsm" as ElementKey;
const TO_ERP = "interface:service.antriebe_erp" as ElementKey;
const SUPPLIERS = "data:einkauf.lieferantenliste" as ElementKey;
const CLAIMS = "data:einkauf.reklamation" as ElementKey;

async function queue(): Promise<LocalReviewQueue> {
  const { model, diagnostics } = await compile(FILES);
  return localReviewQueue(model, diagnostics, "de");
}

function item(queue: LocalReviewQueue, key: ElementKey): LocalReviewItem {
  const found = queue.groups.flatMap((group) => group.items).find((i) => i.element.key === key);
  if (found === undefined) throw new Error(`${key} is not in the queue`);
  return found;
}

const keys = (items: readonly LocalReviewItem[]) => items.map((other) => other.element.key);

describe("a local object's fields", () => {
  test("are its parts: no references, no map rows", async () => {
    const reviewed = await queue();
    const claims = item(reviewed, CLAIMS);
    expect(claims.references).toEqual([]);
    expect(rewrittenReferences(claims, "data:bestellung" as ElementKey)).toEqual([]);
    // A field of another object that references it is a reference.
    expect(item(reviewed, SUPPLIERS).references.map((element) => element.key)).toEqual([
      "field:einkauf.reklamation.lieferant",
    ]);
  });

  test("a field's references makes its object require the referenced local", async () => {
    const reviewed = await queue();
    const forClaims = relatedLocals(reviewed, item(reviewed, CLAIMS));
    expect(keys(forClaims.requires)).toEqual([SUPPLIERS]);
    expect(forClaims.dependents).toEqual([]);
    const forSuppliers = relatedLocals(reviewed, item(reviewed, SUPPLIERS));
    expect(forSuppliers.requires).toEqual([]);
    expect(keys(forSuppliers.dependents)).toEqual([CLAIMS]);
  });
});

describe("the promote batch runs each local after the locals it refers to", () => {
  test("the interface: the system before the master data it leads, then the interface", async () => {
    const { model } = await compile(FILES);
    const reviewed = await queue();
    const exported = item(reviewed, EXPORT);
    const related = relatedLocals(reviewed, exported);
    expect(keys(related.requires).sort()).toEqual([DRIVES, SYSTEM].sort());
    const form = initialPromoteForm(model, exported, related);
    const batch = promoteOperations(model, exported, related, form);
    expect(batch.operations.map((operation) => operation.local)).toEqual([SYSTEM, DRIVES, EXPORT]);
    expect(batch.index).toBe(2);
    const applied = await applyOperations(FILES, batch.operations);
    expect(applied.ok).toBe(true);
  });

  test("the system with both dependents: the master data before the interface carrying it", async () => {
    const { model } = await compile(FILES);
    const reviewed = await queue();
    const system = item(reviewed, SYSTEM);
    const related = relatedLocals(reviewed, system);
    expect(related.requires).toEqual([]);
    expect(keys(related.dependents).sort()).toEqual([DRIVES, EXPORT].sort());
    const form = {
      ...initialPromoteForm(model, system, related),
      along: new Set([DRIVES, EXPORT]),
    };
    const batch = promoteOperations(model, system, related, form);
    expect(batch.operations.map((operation) => operation.local)).toEqual([SYSTEM, DRIVES, EXPORT]);
    expect(batch.index).toBe(0);
    const applied = await applyOperations(FILES, batch.operations);
    expect(applied.ok).toBe(true);
  });

  test("a local that a required local refers to is required too, and goes first", async () => {
    // The interface connects two catalog systems; the master data it carries is led by a local
    // system, which the planner refuses in the catalog as well.
    const { model } = await compile(FILES);
    const reviewed = await queue();
    const toErp = item(reviewed, TO_ERP);
    const related = relatedLocals(reviewed, toErp);
    expect(keys(related.requires).sort()).toEqual([DRIVES, SYSTEM].sort());
    const form = initialPromoteForm(model, toErp, related);
    expect([...form.along].sort()).toEqual([DRIVES, SYSTEM].sort());
    const batch = promoteOperations(model, toErp, related, form);
    expect(batch.operations.map((operation) => operation.local)).toEqual([SYSTEM, DRIVES, TO_ERP]);
    expect((await applyOperations(FILES, batch.operations)).ok).toBe(true);
  });

  test("a field's reference: the referenced local goes first", async () => {
    const { model } = await compile(FILES);
    const reviewed = await queue();
    const claims = item(reviewed, CLAIMS);
    const related = relatedLocals(reviewed, claims);
    const batch = promoteOperations(
      model,
      claims,
      related,
      initialPromoteForm(model, claims, related),
    );
    expect(batch.operations.map((operation) => operation.local)).toEqual([SUPPLIERS, CLAIMS]);
    expect((await applyOperations(FILES, batch.operations)).ok).toBe(true);
  });
});
