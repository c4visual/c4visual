import { type CompanyModel, type Diagnostic, diff, type ElementKey } from "@c4visual/model";
import {
  AUDIENCES,
  type CollapsedGroups,
  deriveView,
  HEATMAP_COLOR_BY,
  LANDSCAPE_GROUPINGS,
  SYSTEM_PARTS,
  type ViewContext,
  type ViewRequest,
  ViewRequestError,
} from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { model as built, department, system } from "./builders";
import { exampleDiagnostics, exampleModel, exampleStepSequences } from "./example";
import { expectEdgeEndsInView } from "./layout-checks";
import { heatmap, journey, landscape, masterDataMap } from "./request";
import { syntheticCompany } from "./synthetic-company";

// Where a line may run (2026-11-16): every edge of every view joins two items of the view, and
// never an item and a group or card it lies in (the owner's PLM context in Management: the
// department Konstruktion, standing for its role, drew a line from its own border to the PLM
// inside it). Derived over every view family of the example and of the synthetic company, every
// audience, grouping, level, parts and collapse state; no layout (the route ends are checked
// where the views are laid out once: test/layout-budget.test.ts, test/layout-scale.test.ts).

const COLLAPSED: readonly (CollapsedGroups | undefined)[] = [undefined, "auto", "all"];

interface Company {
  readonly name: string;
  readonly model: CompanyModel;
  readonly diagnostics: readonly Diagnostic[];
  readonly context: ViewContext;
}

const companies: readonly Company[] = [
  {
    name: "the example",
    model: exampleModel(),
    diagnostics: exampleDiagnostics(),
    context: { stepSequences: exampleStepSequences() },
  },
  { name: "the synthetic company", model: syntheticCompany(120), diagnostics: [], context: {} },
];

function keys(model: CompanyModel, ...kinds: string[]): ElementKey[] {
  return Object.values(model.elements)
    .filter((element) => element !== undefined && kinds.includes(element.kind))
    .map((element) => element?.key as ElementKey)
    .sort();
}

/** Every view family of a company, each as a list of requests. */
function families(model: CompanyModel): [string, ViewRequest[]][] {
  const result: [string, ViewRequest[]][] = [];
  const systems = keys(model, "system");
  const withParts = systems.filter((system) =>
    Object.values(model.elements).some(
      (element) =>
        (element?.kind === "module" || element?.kind === "container") && element.parent === system,
    ),
  );
  for (const audience of AUDIENCES) {
    result.push([
      `journeys, Stammdaten maps and heatmaps (${audience})`,
      [
        ...keys(model, "process").map((process) => journey(process, { audience })),
        masterDataMap({ audience }),
        ...keys(model, "masterData").map((focus) => masterDataMap({ audience, focus })),
        ...HEATMAP_COLOR_BY.map((colorBy) =>
          heatmap({
            audience,
            colorBy,
            ...(colorBy === "property" ? { property: "criticality" } : {}),
            ...(colorBy === "systemProperty" ? { property: "lifecycle" } : {}),
          }),
        ),
      ],
    ]);
    for (const grouping of LANDSCAPE_GROUPINGS) {
      const each = (
        level: "L0" | "L1" | "L2" | "L3",
        focuses: readonly (ElementKey | undefined)[],
      ) =>
        focuses.flatMap((focus) =>
          COLLAPSED.map((collapsed) =>
            landscape({
              level,
              grouping,
              audience,
              ...(focus === undefined ? {} : { focus }),
              ...(collapsed === undefined ? {} : { collapsed }),
            }),
          ),
        );
      result.push([`L0 by ${grouping} (${audience})`, each("L0", [undefined])]);
      result.push([
        `L1 by ${grouping} (${audience})`,
        each("L1", keys(model, "department", "site")),
      ]);
      result.push([`L2 by ${grouping} (${audience})`, each("L2", systems)]);
      result.push([
        `L3 by ${grouping} (${audience})`,
        SYSTEM_PARTS.flatMap((parts) =>
          each("L3", withParts).map((request) => ({ ...request, parts })),
        ),
      ]);
    }
  }
  return result;
}

describe.each(companies)(
  "every edge of $name joins two items of its view, never an item and a group or card it lies in",
  ({ model, diagnostics, context }) => {
    // One case per family: deriving is cheap, the layout is not part of it.
    test.each(families(model))("%s", (_family, requests) => {
      let derived = 0;
      for (const request of requests) {
        let graph: ReturnType<typeof deriveView>;
        try {
          graph = deriveView(model, request, diagnostics, context);
        } catch (error) {
          // A focus the view cannot show (a local tool's L1 site, say) is no view.
          if (error instanceof ViewRequestError) continue;
          throw error;
        }
        derived++;
        expectEdgeEndsInView(graph, JSON.stringify(request));
      }
      expect(derived).toBeGreaterThan(0);
    });
  },
);

describe("a department and the system drawn inside it", () => {
  // The CAD moves from the IT to the Konstruktion that uses it: in the scenario the department's
  // group holds the CAD, so the line between them goes; the comparison draws no removed line
  // either.
  const base = built(
    department("it", { name: "IT" }),
    department("konstruktion", { name: "Konstruktion", uses: ["cad", "erp"] }),
    system("cad", { name: "CAD", owner: "it" }),
    system("erp", { name: "ERP", owner: "it" }),
  );
  const head = built(
    department("it", { name: "IT" }),
    department("konstruktion", { name: "Konstruktion", uses: ["cad", "erp"] }),
    system("cad", { name: "CAD", owner: "konstruktion" }),
    system("erp", { name: "ERP", owner: "it" }),
  );
  const l1 = landscape({ level: "L1", focus: "org:konstruktion" });
  const edges = (graph: ReturnType<typeof deriveView>) => graph.edges.map((edge) => edge.id);

  test("a line to a system outside the department stays, none to the one inside it", () => {
    expect(edges(deriveView(base, l1))).toEqual([
      "edge:uses:group:org:konstruktion|element:cad",
      "edge:uses:group:org:konstruktion|element:erp",
    ]);
    const graph = deriveView(head, l1);
    expect(graph.nodes.find((node) => node.id === "element:cad")?.parent).toBe(
      "group:org:konstruktion",
    );
    expect(edges(graph)).toEqual(["edge:uses:group:org:konstruktion|element:erp"]);
  });

  test("the comparison draws no removed line from the department to the system it now holds", () => {
    const graph = deriveView(head, l1, [], {
      changes: { base, diff: diff(base, head) },
    });
    expect(edges(graph)).toEqual(["edge:uses:group:org:konstruktion|element:erp"]);
    expectEdgeEndsInView(graph, "the comparison");
  });
});
