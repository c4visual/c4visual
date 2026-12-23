import {
  MAX_REVIEW_ADDED_ELEMENTS,
  MAX_REVIEW_ADDED_FIELDS,
  MAX_REVIEW_ADDED_JSON,
  ReviewAddedElements,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  diff,
  type Process,
  type ProcessKey,
  type Provenance,
  type Role,
  type RoleKey,
} from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { previewNames } from "../src/model/preview-names.ts";
import { addedElementReferences, reviewAddedElements } from "../src/proposals/review-additions.ts";

const provenance: Provenance = {
  file: "departments/vertrieb/secret.c4v",
  local: true,
  department: "org:vertrieb",
  range: { start: { line: 3, character: 1 }, end: { line: 8, character: 9 } },
  selectionRange: { start: { line: 3, character: 6 }, end: { line: 3, character: 10 } },
};
function role(id: string, extra: Partial<Role> = {}): Role {
  return {
    kind: "role",
    key: `role:vertrieb.${id}`,
    id,
    name: id,
    department: "org:vertrieb",
    tags: [],
    properties: {},
    uses: [],
    provenance,
    ...extra,
  };
}
function model(roles: Role[]): CompanyModel {
  return {
    elements: Object.fromEntries(roles.map((item) => [item.key, item])) as Record<RoleKey, Role>,
  };
}
function snapshots(after: CompanyModel) {
  return reviewAddedElements(after, diff({ elements: {} }, after).added);
}

describe("bounded added-element projection", () => {
  test("keeps actual values, strips provenance, keeps an authored property named provenance", () => {
    const after = model([
      role("sales", {
        count: 17,
        properties: { provenance: "vom Team" },
        uses: [{ target: "element:erp", purpose: "Angebote pflegen" }],
      }),
    ]);
    const result = snapshots(after);
    expect(ReviewAddedElements.parse(result)).toEqual(result);
    expect(result.items[0]?.fields).toContainEqual({ path: ["count"], value: 17 });
    expect(result.items[0]?.fields).toContainEqual({
      path: ["properties", "provenance"],
      value: "vom Team",
    });
    expect(result.items[0]?.fields).toContainEqual({
      path: ["uses"],
      value: [{ purpose: "Angebote pflegen", target: "element:erp" }],
    });
    expect(JSON.stringify(result)).not.toMatch(/secret\.c4v|selectionRange|"line"|"local"/);
    expect(result.truncated).toBe(false);
    expect(result.items[0]?.truncated).toBe(false);
  });
  test("bounds element count and per-element fields, with explicit omission markers", () => {
    const properties = Object.fromEntries(
      Array.from({ length: 90 }, (_, i) => [`p${i}`, `value${i}`]),
    );
    const after = model(
      Array.from({ length: MAX_REVIEW_ADDED_ELEMENTS + 2 }, (_, i) =>
        role(`r${i}`, { properties }),
      ),
    );
    const result = snapshots(after);
    expect(result.items.length).toBeLessThanOrEqual(MAX_REVIEW_ADDED_ELEMENTS);
    expect(result.items[0]?.fields).toHaveLength(MAX_REVIEW_ADDED_FIELDS);
    expect(result.items[0]?.truncated).toBe(true);
    expect(result.truncated).toBe(true);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(MAX_REVIEW_ADDED_JSON);
    expect(ReviewAddedElements.safeParse(result).success).toBe(true);
    const small = snapshots(model(Array.from({ length: 102 }, (_, i) => role(`r${i}`))));
    expect(small.items).toHaveLength(100);
    expect(small.truncated).toBe(true);
  });
  test("an oversized value is omitted whole, not silently sliced; aggregate JSON remains bounded", () => {
    const after = model(
      Array.from({ length: 100 }, (_, i) =>
        role(`r${i}`, {
          description: "private long text ".repeat(1000),
          properties: { a: "a".repeat(7000), b: "b".repeat(7000) },
          count: 17,
        }),
      ),
    );
    const result = snapshots(after);
    expect(JSON.stringify(result).length).toBeLessThanOrEqual(MAX_REVIEW_ADDED_JSON);
    expect(JSON.stringify(result)).not.toContain("private long text");
    expect(result.items.every((item) => item.truncated)).toBe(true);
    expect(result.items[0]?.fields).toContainEqual({ path: ["count"], value: 17 });
    expect(ReviewAddedElements.safeParse(result).success).toBe(true);
  });
  test("strips nested relationship/step provenance, retains link fields and safe own properties", () => {
    const sales = role("sales");
    const after: CompanyModel = {
      elements: {
        ...model([sales]).elements,
        "element:crm": {
          kind: "system",
          key: "element:crm",
          id: "crm",
          name: "CRM",
          tags: [],
          properties: Object.fromEntries([
            ["__proto__", "authored"],
            ["constructor", "authored too"],
          ]),
          provenance,
          level: 4,
          sites: [],
          supports: [],
          external: false,
          relationships: [
            {
              source: "element:crm.app",
              target: "element:crm.db",
              label: "Aufträge",
              tags: [],
              properties: {},
              provenance,
            },
          ],
        },
        "process:sales": {
          kind: "process",
          key: "process:sales",
          id: "sales",
          name: "Angebote",
          tags: [],
          properties: {},
          provenance,
          department: "org:vertrieb",
          capabilities: [],
          stages: [],
          triggers: [],
          notTriggers: [],
          lanes: [{ id: "Lane_sales", performer: sales.key, provenance }],
          steps: [
            {
              id: "Task_check",
              name: "Prüfen",
              system: "element:crm",
              tags: [],
              properties: {},
              reads: ["data:customer"],
              writes: [],
              via: [],
              manual: false,
              provenance,
            },
          ],
        },
      },
    };
    const result = snapshots(after);
    expect(JSON.stringify(result)).not.toContain("secret.c4v");
    const crm = result.items.find((item) => item.key === "element:crm");
    expect(crm?.fields).toContainEqual({ path: ["properties", "__proto__"], value: "authored" });
    const process = result.items.find((item) => item.key === "process:sales");
    expect(process?.fields).toContainEqual({
      path: ["steps", "Task_check", "system"],
      value: "element:crm",
    });
    expect(process?.fields).toContainEqual({
      path: ["lanes", "Lane_sales", "performer"],
      value: sales.key,
    });
    expect(ReviewAddedElements.safeParse(result).success).toBe(true);
  });
  test("a process whose step calls another process carries the called one among its references", () => {
    const process = (id: string, calls?: ProcessKey): Process => ({
      kind: "process",
      key: `process:${id}`,
      id,
      name: id,
      tags: [],
      properties: {},
      provenance,
      department: "org:vertrieb",
      capabilities: [],
      stages: [],
      triggers: [],
      notTriggers: [],
      lanes: [],
      steps: [
        {
          id: "pruefen",
          name: "Prüfen",
          tags: [],
          properties: {},
          reads: [],
          writes: [],
          via: [],
          manual: false,
          ...(calls === undefined ? {} : { calls }),
          provenance,
        },
      ],
    });
    const called = process("ware_pruefen");
    const before: CompanyModel = { elements: { "process:ware_pruefen": called } };
    const added = process("wareneingang", called.key);
    const after: CompanyModel = { elements: { ...before.elements, "process:wareneingang": added } };
    const result = reviewAddedElements(after, diff(before, after).added);
    expect(result.items[0]?.fields).toContainEqual({
      path: ["steps", "pruefen", "calls"],
      value: "process:ware_pruefen",
    });
    expect(addedElementReferences(result)).toEqual(["org:vertrieb", "process:ware_pruefen"]);
  });
  test("names referenced catalog facts without a client model; free text never drives lookup", () => {
    const after = model([
      role("sales", {
        uses: [{ target: "element:erp", purpose: "org:secret" }],
        description: "org:secret",
        properties: { owner: "org:secret" },
      }),
    ]);
    const result = snapshots(after);
    expect(addedElementReferences(result)).toEqual(["element:erp", "org:vertrieb"]);
    const names = previewNames(
      { elements: {} },
      {
        elements: {
          ...after.elements,
          "element:erp": {
            kind: "system",
            key: "element:erp",
            id: "erp",
            name: "ERP",
            level: 4,
            external: false,
            sites: [],
            supports: [],
            relationships: [],
            tags: [],
            properties: {},
            provenance,
          },
        },
      },
      { added: ["role:vertrieb.sales"], changed: [], removed: [] },
      [],
      addedElementReferences(result),
    );
    expect(names.names["element:erp"]).toBe("ERP");
    expect(Object.hasOwn(names.names, "org:secret")).toBe(false);
  });
  test("output is deterministic and contains no snapshot for an element absent on the to side", () => {
    const after = model([role("sales", { properties: { z: "Z", a: "A" } }), role("other")]);
    const reordered = model([role("other"), role("sales", { properties: { a: "A", z: "Z" } })]);
    expect(snapshots(after)).toEqual(snapshots(reordered));
    expect(reviewAddedElements({ elements: {} }, diff({ elements: {} }, after).added)).toEqual({
      items: [],
      truncated: true,
    });
  });
});

test("new sites name their actual legalEntity reference", () => {
  expect(
    addedElementReferences({
      items: [
        {
          key: "org:west",
          truncated: false,
          fields: [{ path: ["legalEntity"], value: "org:gmbh" }],
        },
      ],
      truncated: false,
    }),
  ).toEqual(["org:gmbh"]);
});

test("a node named properties is not mistaken for an authored-property field", () => {
  expect(
    addedElementReferences({
      items: [
        {
          key: "process:sales",
          truncated: false,
          fields: [
            { path: ["steps", "properties", "system"], value: "element:erp" },
            { path: ["steps", "properties", "properties", "owner"], value: "org:literal" },
          ],
        },
      ],
      truncated: false,
    }),
  ).toEqual(["element:erp"]);
});
