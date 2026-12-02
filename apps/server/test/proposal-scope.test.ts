import type { EditOperation } from "@c4visual/model";
import { describe, expect, test } from "vitest";
import { proposalScope, scopeOf } from "../src/proposals/paths.ts";

// The scope a proposal is stored with: its paths' departments and catalog flag, plus the
// departments its stored `setMaintainedBy` operations name while it changes a catalog file.

const maintains = (department: `org:${string}`, on = true): EditOperation => ({
  op: "setMaintainedBy",
  group: "data:kunde.kontakt",
  department,
  maintains: on,
});

describe("proposalScope", () => {
  test("a catalog-only setMaintainedBy names its department", () => {
    expect(proposalScope(["catalog/masterdata.c4v"], [maintains("org:vertrieb")])).toEqual({
      departments: ["vertrieb"],
      touchesCatalog: true,
    });
    // scopeOf alone reads departments from `departments/<id>/` paths only.
    expect(scopeOf(["catalog/masterdata.c4v"])).toEqual({ departments: [], touchesCatalog: true });
  });

  test("joins the paths' departments, sorted, each once; removals count too", () => {
    const paths = ["catalog/masterdata.c4v", "departments/vertrieb/vertrieb.c4v"];
    const operations: EditOperation[] = [
      maintains("org:vertrieb", false),
      maintains("org:einkauf"),
      { op: "addRole", department: "org:produktion", name: "Planer", id: "planer" },
    ];
    expect(proposalScope(paths, operations)).toEqual({
      departments: ["einkauf", "vertrieb"],
      touchesCatalog: true,
    });
  });

  test("without a changed catalog file the operations add nothing", () => {
    expect(proposalScope(["departments/einkauf/einkauf.c4v"], [maintains("org:vertrieb")])).toEqual(
      { departments: ["einkauf"], touchesCatalog: false },
    );
    expect(proposalScope([], [maintains("org:vertrieb")])).toEqual({
      departments: [],
      touchesCatalog: false,
    });
  });
});
