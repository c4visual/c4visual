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
  toggleAlong,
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

// An interface between two local systems: promoting either system, the interface comes along
// only with the other one.
const LAGER = [
  'department lager "Lager" {',
  '  local system lagerliste "Lagerliste.xlsx" {',
  "    category spreadsheet",
  "  }",
  '  local system etiketten "Etiketten.accdb" {',
  "    category database",
  "  }",
  '  local interface etiketten_export lagerliste -> etiketten "Etikettendaten" {',
  "    protocol file",
  "  }",
  "}",
  "",
].join("\n");

const SYSTEMS = 'system erp "ERP" {\n  category erp\n}\nsystem fsm "FSM" {\n  category other\n}\n';

const FILES: ReadonlyMap<string, string> = new Map([
  ["c4visual.json", '{ "dslVersion": "0", "defaultLocale": "de" }\n'],
  ["catalog/systems.c4v", SYSTEMS],
  ["departments/einkauf/einkauf.c4v", EINKAUF],
  ["departments/lager/lager.c4v", LAGER],
  ["departments/service/service.c4v", SERVICE],
]);

const SYSTEM = "element:service.ersatzteilanfragen" as ElementKey;
const DRIVES = "data:service.antriebsliste" as ElementKey;
const EXPORT = "interface:service.antriebe_fsm" as ElementKey;
const TO_ERP = "interface:service.antriebe_erp" as ElementKey;
const SUPPLIERS = "data:einkauf.lieferantenliste" as ElementKey;
const CLAIMS = "data:einkauf.reklamation" as ElementKey;
const STOCK = "element:lager.lagerliste" as ElementKey;
const LABELS = "element:lager.etiketten" as ElementKey;
const LABEL_EXPORT = "interface:lager.etiketten_export" as ElementKey;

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

describe("a dependent that needs another local", () => {
  test("is offered with it; with every offered box checked the batch plans", async () => {
    const { model } = await compile(FILES);
    const reviewed = await queue();
    for (const [promoted, other] of [
      [STOCK, LABELS],
      [LABELS, STOCK],
    ] as const) {
      const system = item(reviewed, promoted);
      const related = relatedLocals(reviewed, system);
      expect(related.requires).toEqual([]);
      expect(keys(related.dependents)).toEqual([LABEL_EXPORT]);
      expect(keys(related.needed)).toEqual([other]);
      // Every offered box checked.
      const all = new Set([...related.dependents, ...related.needed].map((o) => o.element.key));
      const form = { ...initialPromoteForm(model, system, related), along: all };
      const batch = promoteOperations(model, system, related, form);
      expect(batch.operations.map((operation) => operation.local)).toEqual([
        promoted,
        other,
        LABEL_EXPORT,
      ]);
      expect((await applyOperations(FILES, batch.operations)).ok).toBe(true);
    }
  });

  test("checking the dependent checks what it needs; unchecking that unchecks the dependent", async () => {
    const { model } = await compile(FILES);
    const reviewed = await queue();
    const stock = item(reviewed, STOCK);
    const related = relatedLocals(reviewed, stock);
    const checked = toggleAlong(related, STOCK, new Set(), LABEL_EXPORT, true);
    expect([...checked].sort()).toEqual([LABEL_EXPORT, LABELS].sort());
    const batch = promoteOperations(model, stock, related, {
      ...initialPromoteForm(model, stock, related),
      along: checked,
    });
    expect((await applyOperations(FILES, batch.operations)).ok).toBe(true);
    expect([...toggleAlong(related, STOCK, checked, LABELS, false)]).toEqual([]);
    // The element itself is never taken out or added.
    expect([...toggleAlong(related, STOCK, checked, LABEL_EXPORT, false)]).toEqual([LABELS]);
  });
});
