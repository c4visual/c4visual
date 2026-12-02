// A form of "Änderung vorschlagen" with input never closes silently: the panel
// asks "Änderungen verwerfen?" for any changed field, also while the input is not yet a whole change
// (no operation: "Daten fließen anders" plans nothing until Von, Nach, Daten and the answer are
// chosen) or not a valid one. "Weiter bearbeiten" keeps the form as it was, "Verwerfen" opens the
// other one, "Abbrechen" drops the input. A form opened from a finding has no input of its own,
// and a sent form has none left.
import type { EditPreview } from "@c4visual/api-contract";
import { screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES } from "./example";
import { type ApiRequest, json, openEditPanel, renderApp, session } from "./helpers";
import { proposal } from "./proposal-fixtures";
import { BASE_COMMIT } from "./review-fixtures";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";
const PROPOSALS_URL = "/api/v1/proposals";
/** The panel plans once the input rested 300 ms: most of a find's default second on a busy runner. */
const PREVIEW_WAIT = { timeout: 3000 };
const DATA_FLOW = "Daten fließen anders";
const DESCRIPTION = "Beschreibung korrigieren";
const LOCAL_TOOL = "Wir nutzen ein Werkzeug, das fehlt";
const DEMO_NAME = "Messekontakte täglich übertragen";

/** Any plan: the form's input, not the preview, decides whether a switch asks. */
function anyPreview(): EditPreview {
  return {
    baseCommit: BASE_COMMIT,
    planHash: "planhash-0895",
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

/** Mein Bereich of Vertrieb for its Key-User (the demo's vertrieb), with every preview sent. */
async function renderMyArea() {
  const previews: unknown[] = [];
  const proposals: unknown[] = [];
  const rendered = await renderApp({
    url: "/r/main/my-area",
    session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
    workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
    routes: (request: ApiRequest) => {
      if (request.method !== "POST") return undefined;
      if (request.url === PROPOSALS_URL) {
        proposals.push(request.body);
        return json(201, proposal(15, { title: "Messeleads", origin: "form" }));
      }
      if (request.url !== PREVIEW_URL) return undefined;
      previews.push(request.body);
      return json(200, anyPreview());
    },
  });
  const panel = await openEditPanel(rendered.user, "Änderung vorschlagen");
  const usage = screen.getByRole("region", { name: "Rollen und Systeme" });
  return { ...rendered, panel, usage, previews, proposals };
}

/** "Datenfluss erfassen" on the Medienbruch card of "Zu prüfen". */
async function recordFromFinding(rendered: Awaited<ReturnType<typeof renderMyArea>>) {
  const card = screen
    .getByRole("region", { name: "Zu prüfen" })
    .querySelector<HTMLElement>("[data-code='C4V-PR-003']");
  if (card === null) throw new Error("no Medienbruch card");
  await rendered.user.click(within(card).getByRole("button", { name: "Datenfluss erfassen" }));
}

function segment(panel: HTMLElement, name: string): HTMLInputElement {
  return within(panel).getByRole("radio", { name }) as HTMLInputElement;
}

function combobox(panel: HTMLElement, name: string): HTMLSelectElement {
  return within(panel).getByRole("combobox", { name }) as HTMLSelectElement;
}

function textbox(panel: HTMLElement, name: string): HTMLInputElement | HTMLTextAreaElement {
  return within(panel).getByRole("textbox", { name }) as HTMLInputElement;
}

async function discardDialog() {
  return screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
}

/** The demo's sequence: "Daten fließen anders", Von = CRM, the Name; Nach, Daten, Wie unset. */
async function demoInput(rendered: Awaited<ReturnType<typeof renderMyArea>>) {
  const { user, panel } = rendered;
  await user.click(segment(panel, DATA_FLOW));
  await user.selectOptions(combobox(panel, "Von"), "element:crm");
  const name = textbox(panel, "Name");
  await user.clear(name);
  await user.type(name, DEMO_NAME);
}

describe("a form with input that is no change yet asks first", () => {
  test("the demo's sequence: Von = CRM and a Name, then 'Beschreibung korrigieren' asks", async () => {
    const rendered = await renderMyArea();
    const { user, panel, previews } = rendered;
    await demoInput(rendered);
    // No operation yet: Nach, Daten and the answer are missing.
    expect(panel.querySelector("[data-preview]")).toBeNull();

    await user.click(segment(panel, DESCRIPTION));
    const dialog = await discardDialog();
    expect(
      within(dialog).getByText(`Ihre Eingaben in „${DATA_FLOW}“ gehen verloren.`),
    ).toBeTruthy();
    expect(previews).toEqual([]);
  });

  test("'Weiter bearbeiten' keeps the form as it was", async () => {
    const rendered = await renderMyArea();
    const { user, panel } = rendered;
    await demoInput(rendered);
    await user.click(segment(panel, DESCRIPTION));
    await user.click(
      within(await discardDialog()).getByRole("button", { name: "Weiter bearbeiten" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    expect(segment(panel, DATA_FLOW).checked).toBe(true);
    expect(segment(panel, DESCRIPTION).checked).toBe(false);
    expect(combobox(panel, "Von").value).toBe("element:crm");
    expect(textbox(panel, "Name").value).toBe(DEMO_NAME);

    // It still asks: the input is still there.
    await user.click(segment(panel, LOCAL_TOOL));
    expect(await discardDialog()).toBeTruthy();
  });

  test("'Verwerfen' opens the other form; back again the form starts empty, without asking", async () => {
    const rendered = await renderMyArea();
    const { user, panel } = rendered;
    await demoInput(rendered);
    await user.click(segment(panel, DESCRIPTION));
    await user.click(within(await discardDialog()).getByRole("button", { name: "Verwerfen" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      await within(panel).findByRole("combobox", { name: "Was beschreiben Sie?" }),
    ).toBeTruthy();
    expect(segment(panel, DESCRIPTION).checked).toBe(true);

    await user.click(segment(panel, DATA_FLOW));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(segment(panel, DATA_FLOW).checked).toBe(true);
    expect(combobox(panel, "Von").value).toBe("");
    expect(textbox(panel, "Name").value).toBe("");
  });

  test("partial input in 'Beschreibung korrigieren': another element chosen, the text untouched", async () => {
    const { user, panel } = await renderMyArea();
    await user.click(segment(panel, DESCRIPTION));
    const element = combobox(panel, "Was beschreiben Sie?");
    const other = [...element.options].find(
      (option) => option.value !== "" && option.value !== element.value,
    );
    if (other === undefined) throw new Error("no second element");
    await user.selectOptions(element, other.value);
    expect(panel.querySelector("[data-preview]")).toBeNull();

    await user.click(segment(panel, DATA_FLOW));
    expect(await discardDialog()).toBeTruthy();
  });

  test("invalid input: Von and Nach the same system, the Name emptied", async () => {
    const { user, panel } = await renderMyArea();
    await user.click(segment(panel, DATA_FLOW));
    await user.selectOptions(combobox(panel, "Von"), "element:crm");
    await user.selectOptions(combobox(panel, "Nach"), "element:crm");
    await user.clear(textbox(panel, "Name"));
    expect(textbox(panel, "Name").value).toBe("");

    await user.click(segment(panel, LOCAL_TOOL));
    expect(await discardDialog()).toBeTruthy();
  });

  test("'Abbrechen' drops the input: the next switch opens silently", async () => {
    const rendered = await renderMyArea();
    const { user, panel } = rendered;
    await demoInput(rendered);
    // "Abbrechen" closes the form in the rail; opened again it starts afresh.
    await user.click(within(panel).getByRole("button", { name: "Abbrechen" }));
    expect(screen.queryByRole("region", { name: "Änderung vorschlagen" })).toBeNull();
    const again = await openEditPanel(user);
    await user.click(segment(again, DATA_FLOW));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(combobox(again, "Von").value).toBe("");

    await user.click(segment(again, DESCRIPTION));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(segment(again, DESCRIPTION).checked).toBe(true);
  });

  test("a form opened from a finding has no input of its own: switching closes it silently", async () => {
    const { user, panel } = await renderMyArea();
    const card = screen
      .getByRole("region", { name: "Zu prüfen" })
      .querySelector<HTMLElement>("[data-code='C4V-PR-003']");
    if (card === null) throw new Error("no Medienbruch card");
    await user.click(within(card).getByRole("button", { name: "Datenfluss erfassen" }));
    await waitFor(() => expect(segment(panel, DATA_FLOW).checked).toBe(true));
    expect(combobox(panel, "Von").value).toBe("element:crm");

    await user.click(segment(panel, DESCRIPTION));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(segment(panel, DESCRIPTION).checked).toBe(true);
  });

  test("a whole local tool keeps asking, as before", async () => {
    const { user, panel } = await renderMyArea();
    await user.type(textbox(panel, "Name"), "Messeleads.xlsx");
    await user.click(segment(panel, DATA_FLOW));
    expect(await discardDialog()).toBeTruthy();
  });

  test("a section's input asks before the panel opens; the panel's partial input before the section", async () => {
    const rendered = await renderMyArea();
    const { user, usage } = rendered;
    // The rail holds one form: "Bearbeiten" puts the section's form in the panel's place.
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    const form = screen.getByRole("region", { name: "Wer nutzt was" });
    const count = within(form).getAllByRole("spinbutton", { name: "Personen" })[0];
    if (count === undefined) throw new Error("no role box");
    await user.clear(count);
    await user.type(count, "14");

    await recordFromFinding(rendered);
    const dialog = await discardDialog();
    expect(
      within(dialog).getByText("Ihre Eingaben in „Wer nutzt was“ gehen verloren."),
    ).toBeTruthy();
    await user.click(within(dialog).getByRole("button", { name: "Verwerfen" }));
    const panel = await screen.findByRole("region", { name: "Änderung vorschlagen" });
    await waitFor(() => expect(segment(panel, DATA_FLOW).checked).toBe(true));
    expect(screen.queryByRole("region", { name: "Wer nutzt was" })).toBeNull();

    // A first partial choice in the panel is input too: the section's "Bearbeiten" asks for it.
    await user.selectOptions(combobox(panel, "Nach"), "element:webshop");
    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    expect(
      within(await discardDialog()).getByText(
        "Ihre Eingaben in „Daten fließen anders“ gehen verloren.",
      ),
    ).toBeTruthy();
  });
});

describe("a sent form has no input left", () => {
  /** The walkthrough's start: "Wir nutzen ein Werkzeug, das fehlt" sent, "Vorschlag gesendet". */
  async function sendLocalTool(rendered: Awaited<ReturnType<typeof renderMyArea>>) {
    const { user, panel, proposals } = rendered;
    expect(segment(panel, LOCAL_TOOL).checked).toBe(true);
    await user.type(textbox(panel, "Name"), "Messeleads.xlsx");
    const block = await within(panel).findByRole("region", { name: "Vorschlag" }, PREVIEW_WAIT);
    // Any plan has no summaries, so no suggested title.
    await user.type(
      within(block).getByRole("textbox", { name: "Titel des Vorschlags" }),
      "Messeleads",
    );
    await user.click(within(panel).getByRole("button", { name: "Vorschlag senden" }));
    expect((await within(panel).findByRole("status")).textContent).toContain("Vorschlag gesendet");
    expect(proposals).toHaveLength(1);
  }

  test("the walkthrough's sequence: sent, then 'Datenfluss erfassen' opens the form without asking", async () => {
    const rendered = await renderMyArea();
    const { panel } = rendered;
    await sendLocalTool(rendered);

    await recordFromFinding(rendered);
    // On main before the fix: "Ihre Eingaben in „Wir nutzen ein Werkzeug, das fehlt“ gehen verloren."
    expect(screen.queryByRole("dialog", { name: "Änderungen verwerfen?" })).toBeNull();
    await waitFor(() =>
      expect(within(panel).queryByRole("radio", { name: DATA_FLOW })).not.toBeNull(),
    );
    expect(segment(panel, DATA_FLOW).checked).toBe(true);
    // Opened from the Angebot Medienbruch: its handover fills Von, Nach and Daten.
    expect(combobox(panel, "Von").value).toBe("element:crm");
    expect(combobox(panel, "Nach").value).toBe("element:erp");
    expect(combobox(panel, "Daten").value).toBe("data:angebot");
  });

  test("after sending, a section's 'Bearbeiten' opens without asking, and the panel starts afresh", async () => {
    const rendered = await renderMyArea();
    const { user, panel, usage } = rendered;
    await sendLocalTool(rendered);

    await user.click(within(usage).getByRole("button", { name: "Bearbeiten" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    const form = screen.getByRole("region", { name: "Wer nutzt was" });
    expect(within(form).getAllByRole("spinbutton", { name: "Personen" }).length).toBeGreaterThan(0);
    // The section's form took the panel's place at the top of the rail.
    expect(panel.isConnected).toBe(false);

    const again = await openEditPanel(user);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(textbox(again, "Name").value).toBe("");
  });
});
