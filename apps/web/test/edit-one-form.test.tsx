// Only one form is open on Mein Bereich (docs/design/README.md "Editing in Mein Bereich",
// Who and where): the panel "Änderung vorschlagen" and the section forms "Wer nutzt was" and
// "Pflege ändern" open at the top of the rail and go through the page's `one-form`.
// Every entry opens its form there, preselected, and never changes the content grid. Opening one
// over another one's input asks the approved "Änderungen verwerfen?"; without input the other one
// closes silently. The journey's step-link form: edit-step-links.test.tsx.
import type { EditPreview } from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { createI18n } from "../src/i18n";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, json, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";

/** Any plan: the forms' input, not the preview, decides whether a switch asks. */
function anyPreview(): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0758",
    files: [],
    changes: { added: [], removed: [], changed: [] },
    renamedKeys: {},
    introduced: [],
    resolved: [],
    names: {},
    parents: {},
    steps: {},
    summaries: [],
    canSubmit: true,
  };
}

const routes = (request: ApiRequest) =>
  request.method === "POST" && request.url === PREVIEW_URL ? json(200, anyPreview()) : undefined;

/**
 * Mein Bereich of Vertrieb for its Key-User: the content cards and the rail, whose top holds the
 * one open form.
 */
async function renderMyArea(options: { readonly i18n?: ReturnType<typeof markedI18n> } = {}) {
  const rendered = await renderApp({
    url: "/r/main/my-area",
    session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes,
    ...(options.i18n === undefined ? {} : { i18n: options.i18n }),
  });
  const marked = options.i18n === undefined ? (text: string) => text : mark;
  const usage = await screen.findByRole("region", { name: marked("Rollen und Systeme") });
  const data = screen.getByRole("region", { name: marked("Unsere Daten") });
  const kpis = screen.getByRole("region", { name: marked("Kennzahlen und Berichte") });
  const header = screen.getByRole("button", { name: marked("Änderung vorschlagen") });
  return { ...rendered, usage, data, kpis, header };
}

/** The form at the top of the rail, if one is open. */
function railForm(): HTMLElement | undefined {
  const first = document.querySelector("[data-rail]")?.firstElementChild;
  return first instanceof HTMLElement && first.getAttribute("aria-label") !== "Zu prüfen"
    ? first
    : undefined;
}

/** The panel "Änderung vorschlagen" at the top of the rail. */
function panel(name = "Änderung vorschlagen"): HTMLElement {
  return screen.getByRole("region", { name });
}

/** "Wer nutzt was · Bearbeiten" at the top of the rail. */
function usageForm(): HTMLElement {
  return screen.getByRole("region", { name: "Wer nutzt was" });
}

/** „Pflege ändern“ at the top of the rail. */
function maintenanceForm(): HTMLElement {
  return screen.getByRole("region", { name: "Stammdaten, die wir pflegen" });
}

/** The panel's "Wir nutzen ein Werkzeug, das fehlt" (open when it starts): its Name field. */
function toolName(form: HTMLElement, name = "Name"): HTMLInputElement {
  return within(form).getByRole("textbox", { name }) as HTMLInputElement;
}

/** The checked segment of the panel's form choice. */
function checkedForm(form: HTMLElement): string | undefined {
  return (
    within(form)
      .getAllByRole("radio")
      .find((radio) => (radio as HTMLInputElement).checked)
      ?.closest("label")?.textContent ?? undefined
  );
}

async function discardDialog(title = "Änderungen verwerfen?") {
  return screen.findByRole("dialog", { name: title });
}

describe("only one form is open on Mein Bereich", () => {
  test("every entry opens its form at the top of the rail, preselected; the grid stays as it was", async () => {
    const { user, usage, data, kpis, header } = await renderMyArea();
    const grid = document.querySelector("[data-content-grid]") as HTMLElement;
    const before = grid.innerHTML;
    expect(railForm()).toBeUndefined();
    const review = screen.getByRole("region", { name: "Zu prüfen" });
    const opens: readonly (readonly [HTMLElement, string])[] = [
      [header, "Wir nutzen ein Werkzeug, das fehlt"],
      [within(kpis).getByRole("button", { name: "Kennzahl vorschlagen" }), "Kennzahl vorschlagen"],
      [within(kpis).getByRole("button", { name: "Bericht vorschlagen" }), "Bericht vorschlagen"],
      [
        within(data).getByRole("button", { name: "Feld vorschlagen" }),
        "Feld vorschlagen / beschreiben",
      ],
      [
        within(data).getByRole("button", { name: "Feld beschreiben" }),
        "Feld vorschlagen / beschreiben",
      ],
      [within(review).getByRole("button", { name: "Datenfluss erfassen" }), "Daten fließen anders"],
    ];
    for (const [entry, form] of opens) {
      await user.click(entry);
      await waitFor(() =>
        expect(railForm()?.getAttribute("aria-label")).toBe("Änderung vorschlagen"),
      );
      await waitFor(() => expect(checkedForm(panel())).toBe(form));
      expect(screen.queryByRole("dialog")).toBeNull();
      // Opening a form never changes the content grid.
      expect(grid.innerHTML).toBe(before);
    }
    // The section forms open there too, in place of the panel.
    await user.click(within(data).getByRole("button", { name: "Pflege ändern" }));
    await waitFor(() => expect(railForm()).toBe(maintenanceForm()));
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    expect(grid.innerHTML).toBe(before);
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    await waitFor(() => expect(railForm()).toBe(usageForm()));
    expect(screen.queryByRole("region", { name: "Stammdaten, die wir pflegen" })).toBeNull();
    expect(grid.innerHTML).toBe(before);
    // Each entry exists once: the header's chooser and one link per card.
    expect(screen.getAllByRole("button", { name: "Kennzahl vorschlagen" })).toHaveLength(1);
    expect(screen.getAllByRole("button", { name: "Feld vorschlagen" })).toHaveLength(1);
  });

  test("a section over the panel's input asks; 'Weiter bearbeiten' keeps the panel, 'Verwerfen' opens it", async () => {
    const { user, usage, header } = await renderMyArea();
    await user.click(header);
    await user.type(toolName(panel()), "Messeleads.xlsx");
    const edit = within(usage).getByRole("button", { name: "Bearbeiten" });
    await user.click(edit);
    const dialog = await discardDialog();
    expect(
      within(dialog).getByText(
        "Ihre Eingaben in „Wir nutzen ein Werkzeug, das fehlt“ gehen verloren.",
      ),
    ).toBeTruthy();

    // "Weiter bearbeiten": nothing changes, the focus returns to "Bearbeiten" (as on "Abbrechen").
    await user.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toolName(panel()).value).toBe("Messeleads.xlsx");
    expect(within(usage).getByRole("button", { name: "Bearbeiten" })).toBe(edit);
    await waitFor(() => expect(document.activeElement).toBe(edit));

    // "Verwerfen": the panel goes, the section's form opens in the rail as "Bearbeiten" opens it.
    await user.click(edit);
    await user.click(within(await discardDialog()).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await within(usageForm()).findByRole("button", { name: "Rolle hinzufügen" }),
    ).toBeTruthy();
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    // The focus is in the section's form (its first role's Name), as after "Bearbeiten",
    // and stays there once the dialog's own close focus has run.
    const first = within(usageForm()).getAllByRole("textbox", { name: "Name" })[0];
    await waitFor(() => expect(document.activeElement).toBe(first));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(document.activeElement).toBe(first);
  });

  test("without input the open form closes silently and the other one opens", async () => {
    const { user, usage, data, kpis, header } = await renderMyArea();
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    expect(within(usageForm()).getByRole("button", { name: "Rolle hinzufügen" })).toBeTruthy();

    await user.click(within(data).getByRole("button", { name: "Pflege ändern" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    // "Wer nutzt was" closed, "Pflege ändern" is open with the focus in it.
    expect(screen.queryByRole("region", { name: "Wer nutzt was" })).toBeNull();
    expect(within(maintenanceForm()).getAllByRole("checkbox").length).toBeGreaterThan(0);
    await waitFor(() => expect(maintenanceForm().contains(document.activeElement)).toBe(true));

    // The header's button: the section closes silently too.
    await user.click(header);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "Stammdaten, die wir pflegen" })).toBeNull();
    expect(checkedForm(panel())).toBe("Wir nutzen ein Werkzeug, das fehlt");
    // A card's link over the panel without input switches its form at once.
    await user.click(within(kpis).getByRole("button", { name: "Bericht vorschlagen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await waitFor(() => expect(checkedForm(panel())).toBe("Bericht vorschlagen"));
  });

  test("a card's link over a section's input asks, and 'Verwerfen' opens the panel on its form", async () => {
    const { user, data, kpis } = await renderMyArea();
    await user.click(within(data).getByRole("button", { name: "Pflege ändern" }));
    await user.click(
      within(maintenanceForm()).getByRole("checkbox", {
        name: "Kundenstamm · Kaufmännische Daten",
      }),
    );
    const link = within(kpis).getByRole("button", { name: "Kennzahl vorschlagen" });
    await user.click(link);
    const dialog = await discardDialog();
    expect(
      within(dialog).getByText("Ihre Eingaben in „Stammdaten, die wir pflegen“ gehen verloren."),
    ).toBeTruthy();

    // "Weiter bearbeiten": the section keeps its input, no panel opens.
    await user.click(within(dialog).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      (
        within(maintenanceForm()).getByRole("checkbox", {
          name: "Kundenstamm · Kaufmännische Daten",
        }) as HTMLInputElement
      ).checked,
    ).toBe(false);
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();

    await user.click(link);
    await user.click(within(await discardDialog()).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(checkedForm(panel())).toBe("Kennzahl vorschlagen"));
    expect(screen.queryByRole("region", { name: "Stammdaten, die wir pflegen" })).toBeNull();
  });

  test("the header's 'Änderung vorschlagen' over a section's input asks too", async () => {
    const { user, usage, header } = await renderMyArea();
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    await user.click(
      within(usageForm()).getAllByRole("button", { name: "Rolle entfernen" })[0] as HTMLElement,
    );
    await user.click(header);
    await user.click(within(await discardDialog()).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(railForm()).toBe(panel()));
    expect(screen.queryByRole("region", { name: "Wer nutzt was" })).toBeNull();
  });

  test("while a submit runs nothing else opens; the outcome shows once it is there", async () => {
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { user } = await renderApp({
      url: "/r/main/my-area",
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: async (request: ApiRequest) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, anyPreview());
        if (request.url !== "/api/v1/proposals") return undefined;
        await held;
        return json(201, proposal(41, { title: "Messeleads", origin: "form" }));
      },
    });
    const usage = await screen.findByRole("region", { name: "Rollen und Systeme" });
    await user.click(screen.getByRole("button", { name: "Änderung vorschlagen" }));
    await user.type(toolName(panel()), "Messeleads.xlsx");
    const title = await within(panel()).findByRole("textbox", { name: "Titel des Vorschlags" });
    await user.clear(title);
    await user.type(title, "Messeleads");
    const send = within(panel()).getByRole("button", { name: "Vorschlag senden" });
    await waitFor(() => expect((send as HTMLButtonElement).disabled).toBe(false));
    await user.click(send);
    await within(panel()).findByRole("button", { name: "Wird gesendet …" });

    // The segments and the page's other entries open nothing while it is sent.
    for (const radio of within(panel()).getAllByRole("radio")) {
      expect((radio as HTMLInputElement).disabled).toBe(true);
    }
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByRole("region", { name: "Wer nutzt was" })).toBeNull();

    release();
    expect(await within(panel()).findByRole("status")).toBeTruthy();
    expect(within(panel()).getByText("Vorschlag gesendet")).toBeTruthy();
  });

  test("English, and no hard-coded strings", async () => {
    const i18n = markedI18n();
    const { user, usage, header } = await renderMyArea({ i18n });
    await user.click(header);
    await user.type(toolName(panel(mark("Änderung vorschlagen")), mark("Name")), "Messeleads.xlsx");
    await user.click(within(usage).getByRole("button", { name: mark("Bearbeiten") }));
    const dialog = await discardDialog(mark("Änderungen verwerfen?"));
    expect(
      within(dialog).getByText(
        mark("Ihre Eingaben in „⟦Wir nutzen ein Werkzeug, das fehlt⟧“ gehen verloren."),
      ),
    ).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: mark("Verwerfen") })).toBeTruthy();
    expect(within(dialog).getByRole("button", { name: mark("Weiter bearbeiten") })).toBeTruthy();

    const en = createI18n("en");
    expect(en.t("edit.panel.discard.title")).toBe("Discard changes?");
    expect(
      en.t("edit.panel.discard.description", { form: en.t("explore.myArea.usage.title") }),
    ).toBe("Your input in “Who uses what” is lost.");
  });
});

/** Wraps a text the way `markedI18n` marks every `ui` string. */
function mark(text: string): string {
  return `⟦${text}⟧`;
}

/** German with every ui and enums text marked ⟦…⟧ (as in edit-i18n.test.tsx). */
function markedI18n() {
  const marked = {
    ...resources.de,
    ui: markAll(resources.de.ui) as LocaleResources["ui"],
    enums: markAll(resources.de.enums) as LocaleResources["enums"],
  };
  const i18n = createInstance();
  i18n.use(initReactI18next);
  void i18n.init({
    resources: { de: marked },
    lng: "de",
    ns: ["ui", "diagnostics", "enums", "glossary"],
    defaultNS: "ui",
    initAsync: false,
    interpolation: { escapeValue: false },
  });
  return i18n;
}

function markAll(node: unknown): unknown {
  return typeof node === "string"
    ? mark(node)
    : Object.fromEntries(
        Object.entries(node as object).map(([key, value]) => [key, markAll(value)]),
      );
}
