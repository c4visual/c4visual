// No hard-coded strings in "Änderung vorschlagen": every text of the panel, its
// description form, the preview block, the notes and the sent state comes from `@c4visual/i18n`
// (ui, diagnostics and enums marked); the rest is company data (names, descriptions, keys, paths)
// and the diagnostic messages, which `@c4visual/diagnostic-text` renders from the resources
// themselves and so cannot be marked: they must be exactly the shared renderer's text.
import type { Audience, EditPreview } from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import type { Diagnostic, ModelElement } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { qualifiedName } from "../src/features/views/names";
import {
  AUSSENDIENST,
  DATA_FLOW_INTERFACE,
  dataFlowPreview,
  descriptionPreview,
  medienbruch,
} from "./edit-fixtures";
import { compiledExample, EXAMPLE_COMMIT, EXAMPLE_FILES, exampleCompiled } from "./example";
import { type ApiRequest, json, openEditPanel, pasteInto, renderApp, session } from "./helpers";
import { CODE_NAMES } from "./marked-i18n";
import { proposal } from "./proposal-fixtures";
import { REF_ERROR } from "./review-fixtures";
import { previewSettled } from "./settle";

const PREVIEW_URL = "/api/v1/refs/main/edits/preview";

function mark(node: unknown): unknown {
  return typeof node === "string"
    ? `⟦${node}⟧`
    : Object.fromEntries(Object.entries(node as object).map(([key, value]) => [key, mark(value)]));
}

function markedI18n() {
  const marked = {
    ...resources.de,
    ui: mark(resources.de.ui) as LocaleResources["ui"],
    diagnostics: mark(resources.de.diagnostics) as LocaleResources["diagnostics"],
    enums: mark(resources.de.enums) as LocaleResources["enums"],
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

const NOTE = "Bitte prüfen";

/** Company data the panel shows as it is: names, descriptions, keys, paths, the typed texts. */
async function knownData(
  previews: readonly EditPreview[],
  findings: readonly Diagnostic[] = [],
): Promise<ReadonlySet<string>> {
  const { model } = await exampleCompiled();
  const elements = Object.values(model.elements) as ModelElement[];
  const audiences: readonly Audience[] = ["keyuser", "expert"];
  const messages = audiences.flatMap((audience) =>
    previews.flatMap((preview) =>
      [...preview.introduced, ...preview.resolved, ...findings, REF_ERROR].map((diagnostic) =>
        diagnosticMessage("de", diagnostic, diagnosticLabels(model, audience, preview)),
      ),
    ),
  );
  return new Set([
    ...elements.flatMap((element) => [
      element.name,
      qualifiedName(model, element.key),
      element.key,
      `${element.name} · ${element.key}`,
      ...(element.description === undefined ? [] : [element.description.trim()]),
    ]),
    ...previews.flatMap((preview) => [
      ...Object.values(preview.names),
      ...preview.files.map((file) => file.path),
    ]),
    ...messages,
    AUSSENDIENST.description ?? "",
    NOTE,
    "main",
  ]);
}

/** Codes, DSL paths and field paths (Expert mode). */
const CODE = /^(?:C4V-[A-Z]+-\d{3}|[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*)$/;

function unmarkedTexts(root: HTMLElement, known: ReadonlySet<string>): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    // A note's bold first sentence splits a marked text in two: "⟦… ändern." and " Die IT …⟧";
    // a translation with its own <b> (Trans) leaves the bold part between the two markers.
    const parent = node.parentElement;
    const marked =
      text.includes("⟦") ||
      text.includes("⟧") ||
      (parent?.tagName === "B" && parent.parentElement?.textContent?.includes("⟦") === true);
    if (
      /\p{L}/u.test(text) &&
      !marked &&
      !known.has(text) &&
      !CODE_NAMES.has(text) &&
      !CODE.test(text)
    )
      found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder], optgroup")) {
    for (const attribute of ["aria-label", "title", "placeholder", "label"]) {
      const value = element.getAttribute(attribute);
      if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦")) found.push(value);
    }
  }
  return found;
}

async function renderMarked(options: {
  readonly role: "keyuser" | "expert";
  readonly routes: (request: ApiRequest) => Response | undefined;
  /** Stay on the panel's first form ("Wir nutzen ein Werkzeug, das fehlt"), untouched. */
  readonly firstForm?: boolean;
}) {
  const rendered = await renderApp({
    i18n: markedI18n(),
    url: "/r/main/my-area?department=org%3Avertrieb",
    session: session({ role: options.role, departments: ["org:vertrieb"] }),
    workspace: {
      result: await compiledExample(),
      files: EXAMPLE_FILES,
      commit: EXAMPLE_COMMIT,
    },
    routes: options.routes,
  });
  const panel = await openEditPanel(rendered.user, "⟦Änderung vorschlagen⟧");
  if (options.firstForm === true) return { ...rendered, panel };
  await rendered.user.click(
    within(panel).getByRole("radio", { name: "⟦Beschreibung korrigieren⟧" }),
  );
  await rendered.user.selectOptions(
    within(panel).getByRole("combobox", { name: "⟦Was beschreiben Sie?⟧" }),
    AUSSENDIENST.element,
  );
  await pasteInto(
    rendered.user,
    within(panel).getByRole("textbox", { name: "⟦Beschreibung⟧" }),
    AUSSENDIENST.description ?? "",
  );
  return { ...rendered, panel };
}

describe("no hard-coded strings in the edit panel", () => {
  test("Key-User: form, preview block, VORSCHLAG and the sent state", async () => {
    const preview = descriptionPreview();
    const known = await knownData([preview]);
    const { panel, user } = await renderMarked({
      role: "keyuser",
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, preview);
        if (request.url === "/api/v1/proposals") return json(201, proposal(15, { origin: "form" }));
        return undefined;
      },
    });
    await previewSettled();
    const block = await within(panel).findByRole("region", { name: "⟦Vorschlag⟧" });
    await pasteInto(
      user,
      within(block).getByRole("textbox", { name: "⟦Nachricht an die IT (optional)⟧" }),
      NOTE,
    );
    expect(unmarkedTexts(panel, known)).toEqual([]);

    await user.click(within(panel).getByRole("button", { name: "⟦Vorschlag senden⟧" }));
    await within(panel).findByRole("status");
    expect(unmarkedTexts(panel, known)).toEqual([]);
  });

  test("Expert: keys, DATEIEN, the Expert footer and the gate's error note", async () => {
    const preview = descriptionPreview({ introduced: [REF_ERROR], canSubmit: false });
    const known = await knownData([preview]);
    const { panel } = await renderMarked({
      role: "expert",
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL ? json(200, preview) : undefined,
    });
    await previewSettled();
    await within(panel).findByRole("region", { name: "⟦Dateien⟧" });
    expect(within(panel).getByRole("alert")).toBeTruthy();
    expect(unmarkedTexts(panel, known)).toEqual([]);
  });

  test("the local tool form: its fields, the LOC-001 note, the ID and 'Änderungen verwerfen?'", async () => {
    // The note's bold words sit inside its marked text, in an element of their own.
    const bold = /<b>(.+?)<\/b>/.exec(resources.de.ui.edit.forms.localTool.note)?.[1] ?? "";
    const known = new Set([...(await knownData([])), bold]);
    for (const role of ["keyuser", "expert"] as const) {
      const { panel, user, unmount } = await renderMarked({
        role,
        routes: () => undefined,
        firstForm: true,
      });
      expect(within(panel).getByRole("combobox", { name: "⟦Wer nutzt es?⟧" })).toBeTruthy();
      expect(unmarkedTexts(panel, known)).toEqual([]);
      await user.type(within(panel).getByRole("textbox", { name: "⟦Name⟧" }), "Messeleads.xlsx");
      expect(unmarkedTexts(panel, known)).toEqual([]);
      await user.click(within(panel).getByRole("radio", { name: "⟦Beschreibung korrigieren⟧" }));
      const dialog = await screen.findByRole("dialog", { name: "⟦Änderungen verwerfen?⟧" });
      expect(unmarkedTexts(dialog, known)).toEqual([]);
      unmount();
    }
  });

  test("the neutral notes: a broken department file and 'Erneut versuchen'", async () => {
    let answer = json(422, {
      code: "invalid_edit",
      message: "syntax error",
      details: {
        index: 0,
        reason: "file_has_errors",
        params: { file: "departments/vertrieb/vertrieb.c4v" },
      },
    });
    const known = await knownData([]);
    const { panel, user } = await renderMarked({
      role: "keyuser",
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL ? answer.clone() : undefined,
    });
    await previewSettled();
    await within(panel).findByRole("alert");
    expect(unmarkedTexts(panel, known)).toEqual([]);

    answer = json(500, { code: "internal_error", message: "boom" });
    await user.type(within(panel).getByRole("textbox", { name: "⟦Beschreibung⟧" }), "!");
    await previewSettled();
    await within(panel).findByRole("button", { name: "⟦Erneut versuchen⟧" });
    expect(unmarkedTexts(panel, new Set([...known, `${AUSSENDIENST.description}!`]))).toEqual([]);
  });

  test("'Daten fließen anders': the fields, the kept Medienbruch and the note", async () => {
    const preview = await dataFlowPreview("manual");
    const head = await medienbruch();
    const known = await knownData([preview], [head]);
    // The documented handover's line: the shared renderer's hint, not a text of the panel.
    const { model } = await exampleCompiled();
    const labels = diagnosticLabels(model, "keyuser", preview);
    const documented = {
      ...head,
      params: { ...head.params, manualInterfaces: [DATA_FLOW_INTERFACE] },
    };
    const hint = diagnosticMessage("de", documented, labels).slice(
      diagnosticMessage("de", head, labels).length + 1,
    );
    expect(hint).toBe(
      "Die Übergabe ist als manuelle Schnittstelle „Angebot CRM → ERP“ dokumentiert.",
    );
    const { user } = await renderApp({
      i18n: markedI18n(),
      url: "/r/main/my-area?department=org%3Avertrieb",
      session: session({ role: "keyuser", departments: ["org:vertrieb"] }),
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: (request) =>
        request.method === "POST" && request.url === PREVIEW_URL ? json(200, preview) : undefined,
    });
    const panel = await openEditPanel(user, "⟦Änderung vorschlagen⟧");
    const card = screen
      .getByRole("region", { name: "⟦Zu prüfen⟧" })
      .querySelector<HTMLElement>("[data-code='C4V-PR-003']") as HTMLElement;
    await user.click(within(card).getByRole("button", { name: "⟦Datenfluss erfassen⟧" }));
    await user.click(within(panel).getByRole("radio", { name: "⟦von Hand⟧" }));
    await previewSettled();
    await within(panel).findByRole("region", { name: "⟦Befunde⟧" });
    expect(panel.querySelector("[data-note='medienbruch-remains']")).not.toBeNull();
    expect(unmarkedTexts(panel, new Set([...known, hint]))).toEqual([]);
  });
});

describe("no hard-coded strings in 'Neuer Prozess'", () => {
  test("both ways to describe the process, the Expert's id and files, and the sent state", async () => {
    const preview = descriptionPreview({
      summaries: [
        { op: "addProcess", params: { department: "org:vertrieb", name: "Reklamation" } },
      ],
    });
    const known = await knownData([preview]);
    const rendered = await renderApp({
      i18n: markedI18n(),
      url: "/r/main/my-area?department=org%3Avertrieb",
      session: session({ role: "expert" }),
      workspace: { result: await compiledExample(), files: EXAMPLE_FILES, commit: EXAMPLE_COMMIT },
      routes: (request) => {
        if (request.method !== "POST") return undefined;
        if (request.url === PREVIEW_URL) return json(200, preview);
        if (request.url === "/api/v1/proposals") return json(201, proposal(16, { origin: "form" }));
        return undefined;
      },
    });
    const { user } = rendered;
    const processes = await screen.findByRole("region", { name: "⟦Meine Prozesse⟧" });
    await user.click(within(processes).getByRole("button", { name: "⟦Neuer Prozess⟧" }));
    const dialog = await screen.findByRole("dialog", { name: "⟦Neuer Prozess⟧" });
    await user.type(within(dialog).getByRole("textbox", { name: "⟦Name⟧" }), "Reklamation");
    const paths = new Set([...known, "departments/vertrieb/processes/reklamation.bpmn"]);
    await previewSettled();
    await within(dialog).findByText("departments/vertrieb/vertrieb.c4v");
    expect(unmarkedTexts(dialog, paths)).toEqual([]);

    await user.click(within(dialog).getByRole("radio", { name: "⟦Schritte auflisten⟧" }));
    await user.click(within(dialog).getByRole("button", { name: "⟦Schritt hinzufügen⟧" }));
    expect(unmarkedTexts(dialog, paths)).toEqual([]);
    const propose = within(dialog).getByRole("button", { name: "⟦Als Vorschlag speichern⟧" });
    await previewSettled();
    await waitFor(() => expect((propose as HTMLButtonElement).disabled).toBe(false));
    await user.click(propose);
    await within(dialog).findByRole("status");
    expect(unmarkedTexts(dialog, new Set([...paths, "Vorschlag 16"]))).toEqual([]);
  });
});
