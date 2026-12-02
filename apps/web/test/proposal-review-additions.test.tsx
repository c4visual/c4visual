import type { ProposalReview, Session } from "@c4visual/api-contract";
import { screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { type ApiRequest, renderApp, session } from "./helpers";
import { proposalReview, proposalReviewRoutes } from "./proposal-review-fixtures";
import { reviewRoutes } from "./review-fixtures";

const review = proposalReview({
  diff: {
    added: [
      { key: "role:vertrieb.sales", kind: "role", department: "org:vertrieb" },
      { key: "element:vertrieb.leads", kind: "system", department: "org:vertrieb" },
      { key: "interface:vertrieb.export", kind: "interface", department: "org:vertrieb" },
      { key: "data:customer.sales", kind: "attributeGroup" },
    ],
    removed: [],
    changed: [],
  },
  diagnostics: { introduced: [], resolved: [] },
  names: {
    "role:vertrieb.sales": "Verkaufsberatung",
    "element:vertrieb.leads": "Leads.xlsx",
    "interface:vertrieb.export": "Lead-Export",
    "data:customer.sales": "Vertriebsdaten",
    "data:customer": "Kundenstamm",
    "org:vertrieb": "Vertrieb",
    "element:erp": "ERP",
  },
  parents: { "data:customer.sales": "data:customer" },
  addedElements: {
    items: [
      {
        key: "role:vertrieb.sales",
        truncated: false,
        fields: [
          { path: ["count"], value: 17 },
          { path: ["uses"], value: [{ target: "element:erp", purpose: "Angebote pflegen" }] },
        ],
      },
      {
        key: "element:vertrieb.leads",
        truncated: false,
        fields: [
          { path: ["description"], value: "Liste der Messekontakte" },
          { path: ["vendor"], value: "Beispielanbieter" },
        ],
      },
      {
        key: "interface:vertrieb.export",
        truncated: false,
        fields: [
          { path: ["source"], value: "element:vertrieb.leads" },
          { path: ["target"], value: "element:erp" },
          { path: ["carries"], value: ["data:customer.sales"] },
          { path: ["trigger"], value: { kind: "ondemand" } },
        ],
      },
      {
        key: "data:customer.sales",
        truncated: false,
        fields: [
          { path: ["attributes"], value: ["Kundennummer", "Lieferadresse"] },
          { path: ["leadingSystems"], value: ["element:erp"] },
          { path: ["maintainedBy"], value: ["org:vertrieb"] },
        ],
      },
    ],
    truncated: false,
  },
});
async function open(user: Session, locale: "de" | "en", shown: ProposalReview = review) {
  const proposals = proposalReviewRoutes({ review: shown });
  const refs = reviewRoutes();
  await renderApp({
    url: "/r/main/review/proposals/10",
    session: user,
    locale,
    routes: (request: ApiRequest) => proposals.routes(request) ?? refs(request),
  });
  await screen.findByText(
    (_text, element) => element?.getAttribute("data-key") === "role:vertrieb.sales",
  );
  const blocks = [...document.querySelectorAll('[data-change="added"]')];
  return blocks;
}

describe("new element contents on proposal review", () => {
  test.each(["de", "en"] as const)(
    "Key-User %s sees actual fields and names, without JSON or source paths",
    async (locale) => {
      const blocks = await open(
        session({ role: "keyuser", departments: ["org:vertrieb"] }),
        locale,
      );
      expect(blocks[0]?.textContent).toContain("17");
      expect(blocks[0]?.textContent).toContain("ERP (Angebote pflegen)");
      expect(blocks[1]?.textContent).toContain("Liste der Messekontakte");
      expect(blocks[1]?.textContent).toContain("Beispielanbieter");
      expect(blocks[2]?.textContent).toContain("Leads.xlsx");
      expect(blocks[2]?.textContent).toContain("Kundenstamm · Vertriebsdaten");
      expect(blocks[3]?.textContent).toContain("Lieferadresse");
      expect(blocks[3]?.textContent).toContain("ERP");
      expect(blocks[3]?.textContent).toContain("Vertrieb");
      // An attribute group (model kind `attributeGroup`) reads as the DSL `group`'s label.
      expect(blocks[3]?.querySelector("p")?.textContent).toBe(
        locale === "de" ? "Datengruppe" : "Attribute group",
      );
      for (const block of blocks) {
        expect(block.textContent).not.toContain("attributeGroup");
        expect(block.textContent).not.toMatch(/element:|data:|org:|\.c4v|\{"/);
        expect(block.querySelector(".font-mono")).toBeNull();
      }
    },
  );
  test.each(["de", "en"] as const)(
    "Expert %s sees the same fields with technical keys",
    async (locale) => {
      const blocks = await open(session({ role: "expert" }), locale);
      expect(blocks[0]?.textContent).toContain("17");
      expect(blocks[0]?.textContent).toContain("element:erp (Angebote pflegen)");
      expect(blocks[2]?.textContent).toContain("data:customer.sales");
      expect(blocks[3]?.textContent).toContain("Kundennummer");
      expect(blocks[3]?.textContent).toContain("org:vertrieb");
    },
  );
  test("makes omitted fields and omitted snapshots visible instead of implying completeness", async () => {
    const first = review.addedElements?.items[0];
    if (first === undefined) throw new Error("Missing fixture snapshot");
    const addedElements = {
      items: [{ ...first, truncated: true }],
      truncated: true,
    };
    await open(session({ role: "expert" }), "en", { ...review, addedElements });
    expect(screen.getAllByText(/details.*not shown/i).length).toBeGreaterThanOrEqual(2);
  });
  test("older servers without the optional carrier retain the existing addition header", async () => {
    const { addedElements: _, ...legacy } = review;
    const blocks = await open(session({ role: "keyuser" }), "de", legacy);
    expect(blocks).toHaveLength(4);
    expect(document.querySelector("[data-added-truncated]")).toBeNull();
  });
});

describe("added snapshots preserve literal data and audience boundaries", () => {
  test("authored strings that resemble keys stay literal, including properties named like reference fields", async () => {
    const additions = review.addedElements;
    if (additions === undefined) throw new Error("Missing fixture");
    const first = additions.items[0];
    if (first === undefined) throw new Error("Missing role");
    const fields = [
      { path: ["description"], value: "org:secret" },
      { path: ["properties", "owner"], value: "org:secret" },
      { path: ["tags"], value: ["org:secret"] },
      { path: ["properties", "category"], value: "crm" },
      { path: ["properties", "bpmnFile"], value: "This is an authored property" },
    ];
    const [block] = await open(session({ role: "keyuser" }), "en", {
      ...review,
      names: { ...review.names, "org:secret": "Must never be substituted" },
      addedElements: { ...additions, items: [{ ...first, fields }] },
    });
    expect(block?.querySelector('[data-field="description"]')?.textContent).toContain("org:secret");
    expect(block?.querySelector('[data-field="properties.owner"]')?.textContent).toContain(
      "org:secret",
    );
    expect(block?.querySelector('[data-field="tags"]')?.textContent).toContain("org:secret");
    expect(block?.querySelector('[data-field="properties.category"]')?.textContent).toContain(
      "crm",
    );
    expect(block?.querySelector('[data-field="properties.bpmnFile"]')?.textContent).toContain(
      "This is an authored property",
    );
    expect(block?.textContent).not.toContain("Must never be substituted");
  });
  test.each(["keyuser", "expert"] as const)(
    "%s process additions keep diagram and lane identity audience-appropriate",
    async (role) => {
      const additions = review.addedElements;
      if (additions === undefined) throw new Error("Missing fixture");
      await open(session({ role }), "en", {
        ...review,
        diff: {
          ...review.diff,
          added: [
            ...review.diff.added,
            { key: "process:sales", kind: "process", department: "org:vertrieb" },
          ],
        },
        names: { ...review.names, "process:sales": "Angebote aufnehmen" },
        addedElements: {
          ...additions,
          items: [
            ...additions.items,
            {
              key: "process:sales",
              truncated: false,
              fields: [
                { path: ["bpmnFile"], value: "departments/vertrieb/private.bpmn" },
                { path: ["lanes", "Lane_Private", "performer"], value: "role:vertrieb.sales" },
              ],
            },
          ],
        },
      });
      const block = document.querySelector('[data-key="process:sales"]');
      expect(block?.textContent).toContain(
        role === "expert" ? "departments/vertrieb/private.bpmn" : "Diagram attached",
      );
      if (role === "expert") expect(block?.textContent).toContain("Lane_Private");
      else expect(block?.textContent).not.toMatch(/departments\/|Lane_Private|\.bpmn/);
    },
  );
  test("unnamed constructor step never takes its name from Object.prototype", async () => {
    const additions = review.addedElements;
    if (additions === undefined) throw new Error("Missing fixture");
    await open(session({ role: "keyuser" }), "en", {
      ...review,
      diff: {
        ...review.diff,
        added: [...review.diff.added, { key: "process:sales", kind: "process" }],
      },
      names: { ...review.names, "process:sales": "Angebote aufnehmen" },
      steps: { "process:sales": { named: "Real named step" } },
      addedElements: {
        ...additions,
        items: [
          ...additions.items,
          {
            key: "process:sales",
            truncated: false,
            fields: [{ path: ["steps", "constructor", "manual"], value: true }],
          },
        ],
      },
    });
    const block = document.querySelector('[data-key="process:sales"]');
    expect(block?.textContent).toContain("Unnamed step");
    expect(block?.textContent).not.toMatch(/native code|function Object|constructor/);
  });
});

test("a valid BPMN node named properties still resolves real references, and an authored #2 ID keeps its own name", async () => {
  const additions = review.addedElements;
  if (additions === undefined) throw new Error("Missing fixture");
  await open(session({ role: "keyuser" }), "en", {
    ...review,
    diff: {
      ...review.diff,
      added: [...review.diff.added, { key: "process:sales", kind: "process" }],
    },
    names: { ...review.names, "process:sales": "Angebote aufnehmen" },
    steps: {
      "process:sales": {
        properties: "Valid step",
        Task: "First task",
        "Task#2": "Actual second task",
      },
    },
    addedElements: {
      ...additions,
      items: [
        ...additions.items,
        {
          key: "process:sales",
          truncated: false,
          fields: [
            { path: ["steps", "properties", "system"], value: "element:erp" },
            { path: ["steps", "Task#2", "manual"], value: true },
          ],
        },
      ],
    },
  });
  const block = document.querySelector('[data-key="process:sales"]');
  expect(block?.textContent).toContain("Valid step");
  expect(block?.querySelector('[data-field="steps.properties.system"]')?.textContent).toContain(
    "ERP",
  );
  expect(block?.textContent).not.toContain("element:erp");
  expect(block?.textContent).toContain("Actual second task");
});
