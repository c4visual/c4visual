import type {
  Audience,
  ReviewAddedElements,
  UploadPreview,
  UserRole,
} from "@c4visual/api-contract";
import type { DiffEntry } from "@c4visual/model";
import { screen, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { json, renderApp, session } from "./helpers";
import { reviewRoutes, uploadPreview } from "./review-fixtures";

// The upload preview shows the fields of the added elements, with the proposal review's
// bounded snapshots and its rendering (`FieldRow` with `added`).

const ADDED: DiffEntry[] = [
  { key: "element:vertrieb.leads", kind: "system", department: "org:vertrieb" },
  { key: "interface:vertrieb.export", kind: "interface", department: "org:vertrieb" },
  { key: "data:customer.sales", kind: "attributeGroup" },
];

const SNAPSHOTS: ReviewAddedElements = {
  items: [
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
};

function preview(overrides: Partial<UploadPreview> = {}): UploadPreview {
  return uploadPreview({
    baseCommit: null,
    diagnostics: [],
    delta: { introduced: [], resolved: [] },
    elements: { added: ADDED.map((entry) => entry.key), removed: [], changed: [] },
    diff: { added: ADDED, removed: [], changed: [] },
    addedElements: SNAPSHOTS,
    // As the server names them: the added keys and what their reference fields name (ERP).
    names: {
      "element:vertrieb.leads": "Leads.xlsx",
      "interface:vertrieb.export": "Lead-Export",
      "data:customer.sales": "Vertriebsdaten",
      "data:customer": "Kundenstamm",
      "element:erp": "ERP",
      "org:vertrieb": "Vertrieb",
    },
    parents: { "data:customer.sales": "data:customer" },
    steps: {},
    ...overrides,
  });
}

/** Stages a zip as `role` (in `audience`, if given) and returns the preview's "Elemente". */
async function stage(shown: UploadPreview, role: UserRole, audience?: Audience) {
  if (audience !== undefined) localStorage.setItem("c4v.audience.u-dirk", audience);
  const { user } = await renderApp({
    url: "/r/main/diagnostics",
    session: session({ role }),
    routes: reviewRoutes({ stage: () => json(201, shown) }),
  });
  await user.click(await screen.findByRole("button", { name: "Hochladen" }));
  const dialog = screen.getByRole("dialog", { name: "Dateien hochladen" });
  const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
  if (input === null) throw new Error("no file input");
  const zip = new File([new Uint8Array([0x50, 0x4b, 0x03, 0x04])], "workspace.zip", {
    type: "application/zip",
  });
  await user.upload(input, zip);
  await user.click(within(dialog).getByRole("button", { name: "Prüfen" }));
  await within(dialog).findByText("Änderungen am Modell");
  return within(dialog).getByRole("region", { name: "Änderungen am Modell" });
}

function blocks(changes: HTMLElement): HTMLElement[] {
  return [...changes.querySelectorAll<HTMLElement>("[data-added-fields]")];
}

describe("the fields of added elements in the upload preview", () => {
  test("Key-User mode reads them by name: system, interface endpoints, Stammdaten", async () => {
    const changes = await stage(preview(), "admin", "keyuser");
    const [leads, exported, sales] = blocks(changes);
    expect(blocks(changes).map((block) => block.dataset.addedFields)).toEqual(
      ADDED.map((entry) => entry.key),
    );
    // More than one block: each names its element first, as the changed elements' blocks.
    expect(leads?.textContent).toContain("Leads.xlsx");
    expect(leads?.textContent).toContain("Liste der Messekontakte");
    expect(leads?.textContent).toContain("Beispielanbieter");
    // The interface's endpoints and its data, by name.
    expect(exported?.querySelector('[data-field="source"]')?.textContent).toContain("Leads.xlsx");
    expect(exported?.querySelector('[data-field="target"]')?.textContent).toContain("ERP");
    expect(exported?.textContent).toContain("Kundenstamm · Vertriebsdaten");
    expect(sales?.textContent).toContain("Lieferadresse");
    expect(sales?.textContent).toContain("ERP");
    expect(sales?.textContent).toContain("Vertrieb");
    for (const block of blocks(changes)) {
      expect(block.textContent).not.toMatch(/element:|data:|org:|\.c4v|\{"/);
      expect(block.querySelector(".font-mono")).toBeNull();
    }
    expect(changes.querySelector("[data-added-truncated], [data-added-omitted]")).toBeNull();
  });

  test("Expert mode shows the same fields with the technical keys", async () => {
    const changes = await stage(preview(), "expert");
    const [, exported, sales] = blocks(changes);
    expect(exported?.querySelector('[data-field="target"]')?.textContent).toContain("element:erp");
    expect(exported?.textContent).toContain("data:customer.sales");
    expect(sales?.textContent).toContain("Kundennummer");
    expect(sales?.textContent).toContain("org:vertrieb");
  });

  test("a single block does not repeat its element's name", async () => {
    const [leads] = SNAPSHOTS.items;
    if (leads === undefined) throw new Error("missing fixture");
    const changes = await stage(
      preview({
        elements: { added: ["element:vertrieb.leads"], removed: [], changed: [] },
        diff: { added: ADDED.slice(0, 1), removed: [], changed: [] },
        addedElements: { items: [leads], truncated: false },
      }),
      "admin",
      "keyuser",
    );
    const [block] = blocks(changes);
    // The review page's added rows: label, the added sign (read aloud), the value.
    expect(block?.textContent).toBe(
      "Beschreibung+hinzugefügt Liste der MessekontakteHersteller+hinzugefügt Beispielanbieter",
    );
  });

  test("omitted fields and omitted snapshots are said, never implied complete", async () => {
    const [leads, ...rest] = SNAPSHOTS.items;
    if (leads === undefined) throw new Error("missing fixture");
    const changes = await stage(
      preview({
        addedElements: { items: [{ ...leads, truncated: true }, ...rest], truncated: true },
      }),
      "expert",
    );
    expect(
      changes.querySelector('[data-added-truncated="element:vertrieb.leads"]')?.textContent,
    ).toBe("Weitere Details dieses neuen Elements werden wegen der Umfangsgrenze nicht angezeigt.");
    expect(changes.querySelector("[data-added-omitted]")?.textContent).toBe(
      "Details einiger neuer Elemente werden wegen der Umfangsgrenze nicht angezeigt.",
    );
  });

  test("a preview without snapshots (an older server) lists the new elements only", async () => {
    const { addedElements: _, ...legacy } = preview();
    const changes = await stage(legacy, "expert");
    expect(changes.querySelector('[data-changes="added"]')?.textContent).toBe(
      "Neu · 3vertrieb.leadsvertrieb.exportcustomer.sales",
    );
    expect(blocks(changes)).toEqual([]);
    expect(changes.querySelector("[data-added-omitted]")).toBeNull();
  });

  test("a large first upload shows at most 24 blocks and says the rest is left out", async () => {
    const added = Array.from(
      { length: 120 },
      (_, i): DiffEntry => ({ key: `element:s${String(i).padStart(3, "0")}`, kind: "system" }),
    );
    const changes = await stage(
      preview({
        elements: { added: added.map((entry) => entry.key), removed: [], changed: [] },
        diff: { added, removed: [], changed: [] },
        addedElements: {
          items: added.slice(0, 100).map((entry) => ({
            key: entry.key,
            truncated: false,
            fields: [{ path: ["description"], value: `System ${entry.key}` }],
          })),
          truncated: true,
        },
        names: Object.fromEntries(added.map((entry) => [entry.key, entry.key.slice(8)])),
        parents: {},
      }),
      "expert",
    );
    expect(blocks(changes)).toHaveLength(24);
    expect(blocks(changes)[0]?.dataset.addedFields).toBe("element:s000");
    expect(changes.querySelector("[data-added-omitted]")).not.toBeNull();
  });
});
