import { lineageMatrix, type ModelElement, masterDataLineage } from "@c4visual/model";
import { deriveMasterDataMatrix, deriveView, ViewRequestError } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import {
  department,
  finding,
  group,
  iface,
  masterData,
  model,
  module,
  process,
  system,
} from "./builders";
import { exampleDiagnostics, exampleModel } from "./example";
import { masterDataMap } from "./request";

/** Materialstamm in small: PLM leads design data, the ERP purchasing data, MES and shop consume. */
function material(...extra: ModelElement[]) {
  return model(
    department("konstruktion"),
    department("einkauf"),
    system("plm"),
    system("erp"),
    module("erp.einkauf"),
    system("mes"),
    system("shop"),
    masterData("material", { name: "Materialstamm", consumers: ["mes", "shop"] }),
    group("material.konstruktion", {
      leading: "plm",
      maintainedBy: ["konstruktion"],
      consumers: ["erp"],
    }),
    group("material.einkauf", { leading: "erp.einkauf", maintainedBy: ["einkauf"] }),
    iface("plm_erp", "plm", "erp", { carries: ["material.konstruktion"] }),
    iface("erp_mes", "erp", "mes", { carries: ["material"], protocol: "rest" }),
    iface("erp_shop", "erp", "shop", { carries: ["material.einkauf"], protocol: "manual" }),
    ...extra,
  );
}

describe("Stammdaten map", () => {
  test("focus: a master-data object, or a group standing for its object", () => {
    const error = (focus: string) => {
      try {
        deriveView(exampleModel(), masterDataMap({ focus: focus as `data:${string}` }));
      } catch (thrown) {
        return thrown instanceof ViewRequestError ? [thrown.code, thrown.focus] : thrown;
      }
      return undefined;
    };
    expect(error("data:nope")).toEqual(["focusNotFound", "data:nope"]);
    expect(error("data:angebot")).toEqual(["focusKind", "data:angebot"]);
    expect(error("element:erp")).toEqual(["focusKind", "element:erp"]);
    expect(deriveView(material(), masterDataMap({ focus: "data:material.einkauf" }))).toEqual(
      deriveView(material(), masterDataMap({ focus: "data:material" })),
    );
  });

  test("the object graph: groups, leading systems, maintainers, consumers and deliveries", () => {
    const graph = deriveView(material(), masterDataMap({ focus: "data:material" }));
    expect(graph.nodes.map((n) => [n.id, n.kind, n.parent, n.emphasis])).toEqual([
      ["data:material", "masterData", undefined, "focus"],
      ["data:material.einkauf", "attributeGroup", "data:material", undefined],
      ["data:material.konstruktion", "attributeGroup", "data:material", undefined],
      ["element:erp", "system", undefined, undefined],
      ["element:erp.einkauf", "module", "element:erp", undefined],
      ["element:mes", "system", undefined, undefined],
      ["element:plm", "system", undefined, undefined],
      ["element:shop", "system", undefined, undefined],
      ["org:einkauf", "department", undefined, undefined],
      ["org:konstruktion", "department", undefined, undefined],
    ]);
    expect(graph.edges.map((e) => [e.kind, e.source, e.target, e.status.join(",")])).toEqual([
      ["consumes", "data:material.konstruktion", "element:erp", ""],
      ["consumes", "data:material", "element:mes", ""],
      ["consumes", "data:material", "element:shop", "manual"],
      ["interface", "element:erp", "element:mes", ""],
      ["interface", "element:erp", "element:shop", "manual"],
      ["interface", "element:plm", "element:erp", ""],
      ["leading", "data:material.einkauf", "element:erp.einkauf", ""],
      ["leading", "data:material.konstruktion", "element:plm", ""],
      ["maintains", "org:einkauf", "data:material.einkauf", ""],
      ["maintains", "org:konstruktion", "data:material.konstruktion", ""],
    ]);
    expect(graph.edges.find((e) => e.kind === "maintains")?.id).toBe(
      "edge:maintains:org:einkauf|data:material.einkauf",
    );
  });

  test("Management folds the groups into their object", () => {
    const graph = deriveView(
      material(),
      masterDataMap({ focus: "data:material", audience: "management" }),
    );
    expect(graph.nodes.some((n) => n.kind === "attributeGroup")).toBe(false);
    expect(graph.edges.filter((e) => e.kind !== "interface").map((e) => e.id)).toEqual([
      "edge:consumes:data:material|element:erp",
      "edge:consumes:data:material|element:mes",
      "edge:consumes:data:material|element:shop",
      "edge:leading:data:material|element:erp.einkauf",
      "edge:leading:data:material|element:plm",
      "edge:maintains:org:einkauf|data:material",
      "edge:maintains:org:konstruktion|data:material",
    ]);
  });

  test("a consumer without interface and a local leading system are flagged on their edge", () => {
    const built = material(
      system("einkauf.liste", { local: true }),
      group("material.preise", { leading: "einkauf.liste", consumers: ["plm"] }),
    );
    const diagnostics = [
      finding("C4V-MD-003", "warning", "data:material.preise", {
        data: "data:material.preise",
        consumer: "element:plm",
      }),
      finding("C4V-MD-004", "warning", "data:material.preise", {
        data: "data:material.preise",
        system: "element:einkauf.liste",
      }),
      finding("C4V-MD-001", "error", "data:material.einkauf"),
    ];
    const graph = deriveView(built, masterDataMap({ focus: "data:material" }), diagnostics);
    expect(graph.badges.map((b) => [b.target, b.kind === "finding" ? b.code : b.kind])).toEqual([
      ["data:material.einkauf", "C4V-MD-001"],
      ["edge:consumes:data:material.preise|element:plm", "C4V-MD-003"],
      ["edge:leading:data:material.preise|element:einkauf.liste", "C4V-MD-004"],
    ]);
    expect(graph.nodes.find((n) => n.id === "element:einkauf.liste")?.status).toEqual(["local"]);
  });

  test("findings about processes and roles do not land on maintaining departments", () => {
    const built = material(process("p", { department: "einkauf" }));
    const graph = deriveView(built, masterDataMap(), [
      finding("C4V-PR-003", "warning", "process:p"),
    ]);
    expect(graph.badges).toEqual([]);
    expect(graph.nodes.find((n) => n.id === "org:einkauf")?.severity).toBeUndefined();
  });

  test("without a focus the graph holds every object", () => {
    const graph = deriveView(exampleModel(), masterDataMap());
    expect(graph.nodes.filter((n) => n.kind === "masterData").map((n) => n.id)).toEqual([
      "data:arbeitsplan",
      "data:kunde",
      "data:lieferant",
      "data:material",
      "data:stueckliste",
    ]);
  });

  test("the matrix is the lineage matrix of every object, whatever the focus", () => {
    const built = exampleModel();
    const expected = lineageMatrix(masterDataLineage(built));
    const matrix = deriveView(
      built,
      masterDataMap({ focus: "data:kunde" }),
      exampleDiagnostics(),
    ).matrix;
    expect(matrix?.systems).toEqual(expected.systems);
    expect(matrix?.rows.map(({ severity: _s, codes: _c, ...row }) => row)).toEqual(expected.rows);
    expect(matrix?.rows.filter((row) => row.severity !== undefined)).toMatchObject([
      { data: "data:kunde", severity: "warning", codes: ["C4V-MD-003"] },
    ]);
    expect(deriveView(built, masterDataMap()).matrix?.rows).toEqual(
      deriveView(built, masterDataMap({ focus: "data:material" })).matrix?.rows,
    );
  });

  test("the matrix alone is the map's matrix, without an object graph to lay out", () => {
    const built = exampleModel();
    const diagnostics = exampleDiagnostics();
    const matrix = deriveMasterDataMatrix(built, diagnostics);
    expect(matrix).toEqual(deriveView(built, masterDataMap(), diagnostics).matrix);
    expect(matrix.rows.length).toBeGreaterThan(0);
    expect(matrix.rows.filter((row) => row.severity !== undefined)).toMatchObject([
      { data: "data:kunde", severity: "warning", codes: ["C4V-MD-003"] },
    ]);
    expect(deriveMasterDataMatrix(material(), [])).toEqual(
      deriveView(material(), masterDataMap()).matrix,
    );
  });

  test("matrix refs name rows, columns, maintainers and the modules behind a cell", () => {
    const refs = deriveView(material(), masterDataMap()).matrix?.refs ?? {};
    expect(refs["element:erp.einkauf"]).toEqual({
      kind: "module",
      name: "einkauf",
      system: "element:erp",
    });
    expect(refs["org:konstruktion"]).toEqual({ kind: "department", name: "konstruktion" });
    expect(refs["data:material.konstruktion"]?.kind).toBe("attributeGroup");
    expect(Object.keys(refs)).toEqual([...Object.keys(refs)].sort());
  });
});
