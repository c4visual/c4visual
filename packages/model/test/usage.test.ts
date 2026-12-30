import { departmentUsage, systemUsers } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import {
  actor,
  asset,
  component,
  container,
  department,
  model,
  module,
  process,
  role,
  system,
} from "./builders";

const workspace = model(
  system("erp"),
  module("erp.pps"),
  container("erp.app"),
  component("erp.app.api"),
  system("crm"),
  system("dms"),
  system("unbenutzt"),
  asset("bde_werk_a", { kind: "terminal" }),
  department("vertrieb", {
    uses: [{ target: "dms", purpose: "Angebote ablegen" }, "erp.pps"],
  }),
  role("vertrieb.innendienst", {
    uses: ["crm", "dms", { target: "dms", purpose: "Belege" }, "element:fehlt"],
  }),
  role("vertrieb.aussendienst", { uses: ["crm"] }),
  department("produktion", { uses: ["bde_werk_a", "erp.app.api"] }),
  // The department `geist` is not declared (C4V-FILE-003).
  role("geist.rolle", { uses: ["erp"] }),
  actor("kunde", { uses: ["crm"] }),
  process("o2c", {
    department: "vertrieb",
    steps: [
      { id: "auftrag", system: "erp.app" },
      { id: "freigabe", manual: true },
    ],
  }),
);

describe("departmentUsage", () => {
  test("is the union of each department's own and its roles' uses, sorted", () => {
    expect(departmentUsage(workspace)).toStrictEqual([
      {
        department: "org:produktion",
        target: "element:bde_werk_a",
        by: ["org:produktion"],
        purposes: [],
      },
      {
        department: "org:produktion",
        target: "element:erp.app.api",
        system: "element:erp",
        by: ["org:produktion"],
        purposes: [],
      },
      {
        department: "org:vertrieb",
        target: "element:crm",
        system: "element:crm",
        by: ["role:vertrieb.aussendienst", "role:vertrieb.innendienst"],
        purposes: [],
      },
      {
        department: "org:vertrieb",
        target: "element:dms",
        system: "element:dms",
        by: ["org:vertrieb", "role:vertrieb.innendienst"],
        purposes: ["Angebote ablegen", "Belege"],
      },
      {
        department: "org:vertrieb",
        target: "element:erp.pps",
        system: "element:erp",
        by: ["org:vertrieb"],
        purposes: [],
      },
      {
        department: "org:vertrieb",
        target: "element:fehlt",
        by: ["role:vertrieb.innendienst"],
        purposes: [],
      },
    ]);
  });

  test("an empty model has no usage", () => {
    expect(departmentUsage(model())).toEqual([]);
  });
});

describe("systemUsers", () => {
  test("lists every system with its direct users; parts count for their system", () => {
    expect(systemUsers(workspace)).toStrictEqual([
      {
        system: "element:crm",
        users: ["element:kunde", "role:vertrieb.aussendienst", "role:vertrieb.innendienst"],
        archived: [],
      },
      { system: "element:dms", users: ["org:vertrieb", "role:vertrieb.innendienst"], archived: [] },
      {
        system: "element:erp",
        users: ["org:produktion", "org:vertrieb", "process:o2c", "role:geist.rolle"],
        archived: [],
      },
      { system: "element:unbenutzt", users: [], archived: [] },
    ]);
  });

  test("an archived process stands apart, by the system of the part it names", () => {
    const archived = process("fax", {
      department: "vertrieb",
      properties: { lifecycle: "end_of_life" },
      steps: [{ id: "fax", system: "erp.app" }],
    });
    const erp = systemUsers(model(...Object.values(workspace.elements), archived)).find(
      ({ system }) => system === "element:erp",
    );
    expect(erp?.archived).toEqual(["process:fax"]);
    expect(erp?.users).toEqual([
      "org:produktion",
      "org:vertrieb",
      "process:o2c",
      "role:geist.rolle",
    ]);
  });

  test("does not depend on the order elements were added in", () => {
    const reversed = model(...Object.values(workspace.elements).reverse());
    expect(systemUsers(reversed)).toStrictEqual(systemUsers(workspace));
    expect(departmentUsage(reversed)).toStrictEqual(departmentUsage(workspace));
  });
});
