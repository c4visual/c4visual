// „Einfärben nach“ on the process map (#402): a card whose value has a colour takes the palette's
// tint and border in its default and faded looks; a selection's roles keep their approved looks,
// so the colouring never hides the selection, its predecessors, follow-ups and hints; the legend
// lists the values present under the colouring's name.
import { ColourProfileProvider, ViewCanvas } from "@c4visual/diagram-ui";
import type { ViewEdge, ViewGraph, ViewNode, ViewPropertyFacet } from "@c4visual/views";
import { describe, expect, test } from "vitest";
import { createI18n, renderWithI18n } from "./i18n";

const approved: ViewPropertyFacet = {
  value: "approved",
  label: { key: "review_status.approved", params: { ns: "enums" } },
};
const draft: ViewPropertyFacet = {
  value: "draft",
  label: { key: "review_status.draft", params: { ns: "enums" } },
};
const none: ViewPropertyFacet = { label: { key: "views.processMap.colour.noStatus" } };

const card = (key: string, label: string, x: number, facet: ViewPropertyFacet): ViewNode => ({
  id: key,
  element: key as ViewNode["element"],
  kind: "process",
  label,
  parent: "group:org:vertrieb",
  status: [],
  details: {},
  propertyFacet: facet,
  layout: { x, y: 84, width: 108, height: 36 },
});

const followUp: ViewEdge = {
  id: "followUp:process:angebot->process:auftrag",
  kind: "followUp",
  source: "process:angebot",
  target: "process:auftrag",
  elements: ["process:angebot", "process:auftrag"] as ViewEdge["elements"],
  bidirectional: false,
  status: [],
  details: {},
  layout: {
    points: [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
    ],
  },
};

const GRAPH: ViewGraph = {
  type: "processMap",
  groups: [
    {
      id: "group:org:vertrieb",
      kind: "department",
      element: "org:vertrieb",
      label: { text: "Vertrieb" },
      layout: { x: 24, y: 76, width: 500, height: 52 },
    },
  ],
  nodes: [
    card("process:angebot", "Angebot erstellen", 174, approved),
    card("process:auftrag", "Auftrag erfassen", 290, draft),
    card("process:reklamation", "Reklamation", 406, none),
  ],
  edges: [followUp],
  badges: [],
  legend: [{ facet: "kind", value: "process", label: { key: "views.legend.kind.process" } }],
  layout: { width: 548, height: 160 },
  propertyColoring: {
    property: "review_status",
    label: { key: "wellKnownProperty.review_status", params: { ns: "enums" } },
    scale: ["draft", "in_review", "approved", "rework"],
    buckets: [
      { ...draft, items: ["process:auftrag"] },
      { ...approved, items: ["process:angebot"] },
      { ...none, items: ["process:reklamation"] },
    ],
  },
  processMap: {
    valueStream: "valueStream:o2c",
    valueStreams: ["valueStream:o2c"],
    stages: [],
    lanes: [{ group: "group:org:vertrieb", kind: "department", depth: 0 }],
    columns: {},
    relations: [
      {
        process: "process:angebot",
        predecessors: [],
        followUps: ["process:auftrag"],
        hints: [],
      },
      {
        process: "process:auftrag",
        predecessors: ["process:angebot"],
        followUps: [],
        hints: [],
      },
      { process: "process:reklamation", predecessors: [], followUps: [], hints: [] },
    ],
    hints: true,
    departments: {},
    refs: {},
    reviewStatuses: { "process:angebot": "approved", "process:auftrag": "draft" },
  },
};

function lookOf(id: string): HTMLElement {
  const node = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  const look = node?.querySelector<HTMLElement>("[data-process-card]");
  if (look === null || look === undefined) throw new Error(`no card ${id}`);
  return look;
}

describe("the process map coloured by review status", () => {
  const i18n = createI18n("de");

  test("Standard tints the cards with a status; „ohne Status“ stays white", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} legend />, i18n);
    expect(lookOf("process:angebot").dataset.palette).toBe("green");
    expect(lookOf("process:angebot").className).toContain("bg-palette-green-tint");
    expect(lookOf("process:auftrag").dataset.palette).toBe("blue");
    expect(lookOf("process:reklamation").dataset.palette).toBeUndefined();
    expect(lookOf("process:reklamation").className).toContain("bg-surface");
    expect(lookOf("process:angebot").querySelector("[title]")?.getAttribute("title")).toBe(
      "Angebot erstellen · Abgestimmt",
    );
    const legend = [...document.querySelectorAll<HTMLElement>("[data-legend]")].map(
      (row) => row.textContent,
    );
    expect(legend).toEqual(expect.arrayContaining(["Entwurf", "Abgestimmt", "ohne Status"]));
    expect(document.body.textContent).toContain("Legende · Status");
  });

  test("a saved profile overrides a value", () => {
    renderWithI18n(
      <ColourProfileProvider colours={{ review_status: { approved: "teal" } }}>
        <ViewCanvas graph={GRAPH} />
      </ColourProfileProvider>,
      i18n,
    );
    expect(lookOf("process:angebot").dataset.palette).toBe("teal");
    expect(lookOf("process:auftrag").dataset.palette).toBe("blue");
  });

  test("a selection keeps its approved looks over the colouring", () => {
    renderWithI18n(<ViewCanvas graph={GRAPH} selection="process:angebot" />, i18n);
    const selected = lookOf("process:angebot");
    expect(selected.dataset.processRole).toBe("selected");
    expect(selected.dataset.palette).toBeUndefined();
    expect(selected.className).toContain("border-accent-line");
    const next = lookOf("process:auftrag");
    expect(next.dataset.processRole).toBe("followUp");
    expect(next.dataset.palette).toBeUndefined();
    expect(next.className).toContain("bg-accent-tint");
    // An unrelated card fades and keeps its tint.
    const faded = lookOf("process:reklamation");
    expect(faded.dataset.processRole).toBe("faded");
  });
});
