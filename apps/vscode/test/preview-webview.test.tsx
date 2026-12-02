// @vitest-environment jsdom
// The preview's webview in jsdom: `startPreview` on a stand-in for VS Code's webview
// API renders the Editor design's "Vorschau" from the laid-out graph the language server answers
// (`PreviewViews`, the server's `c4v/view`, on a tiny compiled workspace), with the canvas
// filling the column and the list under it ("Auswahl" and the selection's first details); it
// posts `ready` and `togglePin`, shows the pin and its meta line, shows a landscape's chevrons
// and posts `toggleGroup`, takes light or dark from `theme` messages, ignores foreign
// messages, and speaks German and English.
import "./dom-stubs";
import { compile } from "@c4visual/engine";
import { getResources, type Locale } from "@c4visual/i18n";
import { act, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, test } from "vitest";
import type { HostMessage, WebviewMessage } from "../src/preview-messages";
import { PreviewViews } from "../src/preview-views";
import type { PreviewGraph } from "../src/protocol";
import { startPreview } from "../src/webview/start-preview";

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/systems.c4v",
    [
      'system crm "CRM" {',
      '  module angebote "Angebote"',
      "}",
      "",
      'system erp "ERP" {',
      "}",
      "",
      'interface crm_erp_angebot crm -> erp "Angebote" {',
      "  protocol rest",
      "}",
      "",
      'interface crm_erp_bestellung crm -> erp "Bestellungen" {',
      "  protocol rest",
      "}",
      "",
      'actor kunde "Kunde" {',
      "  uses crm",
      "}",
      "",
    ].join("\n"),
  ],
]);

let crm: PreviewGraph;
let angebot: PreviewGraph;
/** The second interface CRM → ERP, drawn inside the first one's line. */
let bestellung: PreviewGraph;
/** The company landscape of the actor (L0): systems without an owner in "Ohne Eigentümer". */
let kunde: PreviewGraph;
/** The same, "Ohne Eigentümer" collapsed. */
let kundeCollapsed: PreviewGraph;
let views: PreviewViews;
let result: Awaited<ReturnType<typeof compile>>;

beforeAll(async () => {
  result = await compile(FILES);
  views = new PreviewViews();
  const view = async (key: string, collapsed?: readonly string[]) => {
    const answer = await views.view({ version: 1, result }, key, collapsed);
    if (answer === null) throw new Error(`no view of ${key}`);
    return answer;
  };
  crm = await view("element:crm");
  angebot = await view("interface:crm_erp_angebot");
  bestellung = await view("interface:crm_erp_bestellung");
  kunde = await view("element:kunde");
  kundeCollapsed = await view("element:kunde", ["group:unowned"]);
});

let stop: (() => void) | undefined;

afterEach(() => {
  stop?.();
  stop = undefined;
  document.documentElement.className = "";
});

/** Starts the preview in a fresh `#root` of a page in `lang`; returns what it posted. */
function start(lang: Locale = "de"): WebviewMessage[] {
  document.documentElement.lang = lang;
  document.body.replaceChildren();
  const container = document.createElement("div");
  container.id = "root";
  document.body.append(container);
  const posted: WebviewMessage[] = [];
  act(() => {
    stop = startPreview(container, { postMessage: (message) => posted.push(message) });
  });
  return posted;
}

/** The extension posts `message` to the page. */
function receive(message: HostMessage | Record<string, unknown>): void {
  act(() => {
    window.dispatchEvent(new MessageEvent("message", { data: message }));
  });
}

function preview(): HTMLElement {
  return screen.getByRole("region", { name: /^Vorschau|^Preview/ });
}

function meta(): string {
  return within(preview()).getByText(/·/, { selector: "p" }).textContent ?? "";
}

/** The list under the canvas as label → value pairs. */
function facts(): [string, string][] {
  const list = preview().querySelector("dl");
  if (list === null) throw new Error("no facts list");
  const labels = [...list.querySelectorAll("dt")];
  return labels.map((label) => [
    label.textContent ?? "",
    label.nextElementSibling?.textContent ?? "",
  ]);
}

function node(id: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>(".react-flow__node")].find(
    (candidate) => candidate.dataset.id === id,
  );
  if (found === undefined) throw new Error(`no node ${id}`);
  return found;
}

describe("the preview webview", () => {
  test("posts ready and shows the empty state until the first view", () => {
    const posted = start();
    expect(posted).toEqual([{ type: "ready" }]);
    const texts = getResources("de", "ui").editor.preview;
    expect(within(preview()).getByRole("heading", { name: texts.title })).toBeTruthy();
    expect(within(preview()).getByText(texts.empty)).toBeTruthy();
    const pin = within(preview()).getByRole("button", { name: texts.pin });
    expect((pin as HTMLButtonElement).disabled).toBe(true);
  });

  test("renders the laid-out view previewTarget picked, the declaration selected", () => {
    expect(crm.target).toMatchObject({ view: "systemContext", focus: "element:crm" });
    expect(crm.graph.nodes.every((item) => item.layout !== undefined)).toBe(true);
    start();
    receive({ type: "state", state: { view: crm, pinned: false, cursorFile: "systems.c4v" } });
    expect(within(preview()).getByText("element:crm").className).toContain("font-mono");
    expect(meta()).toBe("Systemkontext CRM · folgt dem Cursor");
    const canvas = within(preview()).getByLabelText("Vorschau: Systemkontext CRM");
    expect(within(canvas).getAllByText("CRM").length).toBeGreaterThan(0);
    expect(within(canvas).getAllByText("ERP").length).toBeGreaterThan(0);
    expect(node("element:crm").getAttribute("aria-pressed")).toBe("true");
    // The canvas fills the column: the section is a full-height column, the canvas its rest.
    expect(preview().className).toContain("h-full");
    expect(canvas.parentElement?.className).toContain("flex-1");
    // Under the canvas, as on the design: "Auswahl" with the DSL path, then the first details.
    expect(facts()[0]).toEqual(["Auswahl", "crm"]);
    expect(facts()).toContainEqual(["Teile", "CRM · Angebote"]);
    expect(preview().querySelector("dl")?.className).toContain("shrink-0");
  });

  test("an interface's view selects its edge; a part's view names its system", () => {
    start();
    receive({ type: "state", state: { view: angebot, pinned: false } });
    expect(angebot.target.selection).toBe("edge:interface:crm_erp_angebot");
    expect(meta()).toBe("Systemkontext CRM · folgt dem Cursor");
    const edge = document.querySelector(
      '.react-flow__edge[data-id="edge:interface:crm_erp_angebot"]',
    );
    expect(edge).not.toBeNull();
    // The list is the interface's: its ends by name, its protocol as the enum's label.
    expect(facts().slice(0, 3)).toEqual([
      ["Auswahl", "crm_erp_angebot"],
      ["Von", "CRM"],
      ["Nach", "ERP"],
    ]);
    expect(facts()).toContainEqual(["Protokoll", "REST"]);
  });

  test("an interface drawn inside another's line lists its own details", () => {
    start();
    receive({ type: "state", state: { view: bestellung, pinned: false } });
    // One line for both interfaces CRM → ERP, under the first one's id.
    expect(
      document.querySelector('.react-flow__edge[data-id="edge:interface:crm_erp_bestellung"]'),
    ).toBeNull();
    expect(
      document.querySelector('.react-flow__edge[data-id="edge:interface:crm_erp_angebot"]'),
    ).not.toBeNull();
    expect(facts()[0]).toEqual(["Auswahl", "crm_erp_bestellung"]);
  });

  test("a click on the canvas lists the clicked element's details", () => {
    start();
    receive({ type: "state", state: { view: angebot, pinned: false } });
    act(() => node("element:erp").click());
    expect(facts()[0]).toEqual(["Auswahl", "erp"]);
    expect(Object.keys(angebot.facts).sort()).toEqual(
      expect.arrayContaining(["element:crm", "element:erp", "interface:crm_erp_angebot"]),
    );
  });

  test("Anheften posts togglePin; pinned, the meta line names the cursor's file", () => {
    const posted = start();
    receive({ type: "state", state: { view: crm, pinned: false, cursorFile: "systems.c4v" } });
    const texts = getResources("de", "ui").editor.preview;
    const pin = within(preview()).getByRole("button", { name: texts.pin });
    expect(pin.getAttribute("aria-pressed")).toBe("false");
    act(() => pin.click());
    expect(posted).toEqual([{ type: "ready" }, { type: "togglePin" }]);

    receive({ type: "state", state: { view: crm, pinned: true, cursorFile: "vertrieb.c4v" } });
    expect(screen.getByRole("region", { name: texts.labelPinned })).toBeTruthy();
    const pinned = within(preview()).getByRole("button", { name: texts.pinned });
    expect(pinned.getAttribute("aria-pressed")).toBe("true");
    expect(pinned.className).toContain("bg-accent-tint");
    expect(meta()).toBe("Systemkontext CRM · angeheftet, der Cursor steht in vertrieb.c4v");
    expect(within(preview()).getByText("vertrieb.c4v").className).toBe("font-mono");
    // The pinned view stays while the cursor moves on: the extension sends the same view.
    expect(within(preview()).getByLabelText("Vorschau: Systemkontext CRM")).toBeTruthy();
  });

  test("a landscape draws the groups its request collapses, cached per set of groups", async () => {
    expect(kunde.target).toMatchObject({ view: "company", request: { level: "L0" } });
    expect(kunde.target.request).not.toHaveProperty("collapsed");
    const unowned = (view: PreviewGraph | null) =>
      view?.graph.groups.find((group) => group.id === "group:unowned");
    expect(unowned(kunde)).toMatchObject({ collapsible: true });
    expect(unowned(kunde)).not.toHaveProperty("collapsed");
    expect(kundeCollapsed.target.request).toMatchObject({ collapsed: ["group:unowned"] });
    expect(unowned(kundeCollapsed)?.collapsed?.counts).toEqual([
      expect.objectContaining({ kind: "system", count: 2 }),
    ]);
    expect(kundeCollapsed.graph.nodes.map((item) => item.id)).toEqual(["element:kunde"]);
    // The same set in another spelling is the cached view; no groups is the expanded view.
    const again = await views.view({ version: 1, result }, "element:kunde", [
      "group:unowned",
      "group:unowned",
    ]);
    expect(again?.graph).toBe(kundeCollapsed.graph);
    const expanded = await views.view({ version: 1, result }, "element:kunde", []);
    expect(expanded?.graph).toEqual(kunde.graph);
    expect(unowned(expanded)).not.toHaveProperty("collapsed");
  });

  test("a landscape's groups show the chevron; pressed, it posts toggleGroup", () => {
    const posted = start();
    receive({ type: "state", state: { view: kunde, pinned: false } });
    const chevron = () => {
      const found = document.querySelector<HTMLButtonElement>('[data-toggle="group:unowned"]');
      if (found === null) throw new Error("no chevron");
      return found;
    };
    expect(chevron().getAttribute("aria-expanded")).toBe("true");
    // The group that holds the declaration cannot collapse.
    expect(document.querySelector('[data-toggle="group:external"]')).toBeNull();
    act(() => chevron().click());
    expect(posted.at(-1)).toEqual({
      type: "toggleGroup",
      key: "element:kunde",
      group: "group:unowned",
    });

    // The extension answers the view with the group collapsed: one card, its chevron to expand.
    receive({ type: "state", state: { view: kundeCollapsed, pinned: false } });
    expect(chevron().getAttribute("aria-expanded")).toBe("false");
    expect(node("element:kunde").getAttribute("aria-pressed")).toBe("true");
    act(() => chevron().click());
    expect(posted.filter((message) => message.type === "toggleGroup")).toHaveLength(2);
  });

  test("light or dark follows the theme messages; other messages change nothing", () => {
    start();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    receive({ type: "theme", dark: true });
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    receive({ type: "theme", dark: false });
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    receive({ type: "state" });
    receive({ type: "open", view: crm });
    expect(within(preview()).getByText(getResources("de", "ui").editor.preview.empty)).toBeTruthy();
  });

  test("speaks English on an English page", () => {
    const texts = getResources("en", "ui").editor.preview;
    start("en");
    expect(within(preview()).getByText(texts.empty)).toBeTruthy();
    receive({ type: "state", state: { view: crm, pinned: true } });
    expect(meta()).toBe("System context CRM · pinned");
    expect(within(preview()).getByRole("button", { name: texts.pinned })).toBeTruthy();
    expect(within(preview()).getByLabelText("Preview: System context CRM")).toBeTruthy();
    expect(facts()[0]).toEqual(["Selection", "crm"]);
    expect(facts()).toContainEqual(["Parts", "CRM · Angebote"]);
  });
});
