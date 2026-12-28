// The documents' lists and dialogs in both languages (invariant 9, #633): rendered with every resource in marks, only the
// company's own data stands without them, and in English no page falls back to German.
import type { AffectedDocumentsResponse } from "@c4visual/api-contract";
import type { ModelElement } from "@c4visual/model";
import { QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import type { i18n } from "i18next";
import { I18nextProvider } from "react-i18next";
import { describe, expect, test } from "vitest";
import { LastDocumentsQuestion } from "../src/features/documents/last-documents";
import { createI18n } from "../src/i18n";
import { createQueryClient } from "../src/lib/query-client";
import {
  BESTELLEN,
  DOCUMENT_COMMIT,
  DOCUMENT_TEXTS,
  DOCUMENT_WORKSPACE,
  documentResult,
  documentRoutes,
  textAnswer,
} from "./document-fixtures";
import { json, renderApp, session } from "./helpers";
import { markedI18n, unmarkedTexts } from "./marked-i18n";
import { holds, queriesSettled, viewsSettled } from "./settle";

const SCENARIO = "scenario/erp-2027";
const PLACE = { target: "process:p2p", name: "Purchase-to-Pay" } as const;
const own = { department: "org:einkauf", departmentName: "Einkauf", proposal: null } as const;
/** A row in every state, with every kind of reason. */
const AFFECTED: AffectedDocumentsResponse = {
  from: "a".repeat(40),
  fromCommittedAt: "2026-12-01T08:00:00.000Z",
  commit: DOCUMENT_COMMIT,
  documents: [
    {
      ...own,
      document: BESTELLEN,
      name: "Bestellen im ERP",
      documentKind: "work_instruction",
      places: [{ ...PLACE, step: "bestellen", stepName: "Bestellung anlegen" }],
      reasons: [
        { reason: "text" },
        { reason: "base-text", document: BESTELLEN },
        { reason: "no-text" },
        { reason: "element", target: "element:erp", name: "ERP" },
        {
          reason: "facts",
          changes: [
            {
              target: "process:p2p",
              step: "bestellen",
              gone: false,
              parts: [
                { step: "bestellen", name: "Bestellung anlegen", state: "added", facts: [] },
                { step: "faxen", name: "Bestellung faxen", state: "gone", facts: [] },
              ],
            },
          ],
        },
      ],
      state: "ready",
    },
    ...(["not-revised", "step-changed", "waiting", "taken-over", "elsewhere", null] as const).map(
      (state, index) => ({
        ...own,
        document: `document:einkauf.d${index}` as const,
        name: `Dokument ${index}`,
        documentKind: "test_case" as const,
        places: [PLACE],
        reasons: [{ reason: state === null ? ("removed" as const) : ("added" as const) }],
        state,
        ...(state === "waiting" ? { proposal: 12 } : {}),
      }),
    ),
  ],
  processes: (["added", "changed", "uncovered"] as const).map((change, index) => ({
    process: `process:p${index}` as const,
    name: `Prozess ${index}`,
    department: "org:einkauf",
    change,
    instructionMissing: true,
    reviewStatus: index === 0 ? null : "approved",
    testCases: index === 0 ? [] : [{ document: BESTELLEN, name: "x", state: "ready" }],
  })),
};

const elements = Object.values(documentResult.model.elements) as ModelElement[];
/** What the company's own files say: names, texts, addresses. */
const DATA = [
  "main",
  ...elements.map(({ name }) => name),
  ...elements.flatMap((element) =>
    element.kind === "process" ? element.steps.map(({ name, id }) => name ?? id) : [],
  ),
  ...[...DOCUMENT_TEXTS.values()].map((text) => text.trim()),
  ...AFFECTED.documents.map(({ name }) => name),
  ...AFFECTED.processes.map(({ name }) => name),
  "Bestellung faxen",
  "Im Fax.",
  "https://",
  "javascript:alert(1)",
];

type Language = { readonly i18n: i18n } | { readonly locale: "en" };

async function open(url: string, language: Language) {
  const documents = documentRoutes({
    text: (ref, key) =>
      json(
        200,
        textAnswer(key, ref === "main" && url.includes("changes") ? { text: "Im Fax.\n" } : {}),
      ),
  });
  const app = await renderApp({
    url,
    session: session({ role: "keyuser", departments: ["org:einkauf"] }),
    workspace: DOCUMENT_WORKSPACE,
    ...language,
    routes: (request) =>
      request.url.startsWith("/api/v1/compare/documents")
        ? json(200, AFFECTED)
        : documents(request),
  });
  await holds(() => document.querySelector("main h1") !== null);
  await queriesSettled(app.queryClient);
  return app;
}
const main = () => document.querySelector("main") as HTMLElement;
const dialog = () => screen.findByRole("dialog");
const press = (name: RegExp) => screen.getAllByRole("button", { name })[0] as HTMLElement;

/** What each place says in English: headings, a kind or a state, a count or a date. */
const ENGLISH = {
  "„Anleitungen“": [
    "How it is done: work instructions, test cases and guides to systems",
    "All departments",
    "4 documents",
    "Step: Bestellung anlegen",
  ],
  "„Betroffene Dokumente“": [
    "Which documents a change affects, why, and which are ready.",
    "Counted from the branch point on main, 1 December 2026",
    "3 missing · 1 not revised",
    "Waiting for approval",
    "Bestellung faxen – This step is gone",
    "Work instruction now missing",
  ],
  "the instructions beside a process": [
    "For a step that no longer exists",
    "Step “Bestellung anlegen”",
    "Approved by Kai Keyuser on 12 Dec 2026",
    "This document is kept in another system:",
  ],
  "the link dialog": [
    "The document stays in the system it is in.",
    "The address starts with https:// or http://.",
    "Work instruction",
    "Fill in all fields first",
  ],
  "the compare dialog": ["Both texts in full.", "Today (main)", "Scenario erp-2027", "Difference:"],
  "the keep-or-delete question": ["Documents without an assignment", "Keep it for the department"],
} as const;
type Place = keyof typeof ENGLISH;

/** Each place, opened as far as it goes; the element that is read. */
const PLACES: Readonly<Record<Place, (language: Language) => Promise<HTMLElement>>> = {
  "„Anleitungen“": async (language) => {
    await open("/r/main/instructions", language);
    return main();
  },
  "„Betroffene Dokumente“": async (language) => {
    const { user } = await open(
      `/r/${encodeURIComponent(SCENARIO)}/instructions/changes`,
      language,
    );
    // All reasons, not only the first four.
    await user.click(press(/2 weitere Änderungen|2 more changes/));
    return main();
  },
  "the instructions beside a process": async (language) => {
    localStorage.setItem("c4v.processComments.rail", "open");
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const { user, queryClient } = await open("/r/main/process/p2p", language);
    await viewsSettled(queryClient);
    const rail = document.querySelector("[data-process-rail]") as HTMLElement;
    // Each of these opens in the whole list: a text and both kinds of address.
    for (const name of ["Bestellen per Fax", "Einkaufsbedingungen", "Alte Ablage"]) {
      await user.click(within(rail).getByRole("button", { name: new RegExp(`^${name}`) }));
    }
    await within(rail).findByText("Fax einlegen.");
    return rail;
  },
  "the link dialog": async (language) => {
    const { user } = await open("/r/main/instructions", language);
    await user.click(press(/Vorhandenes Dokument verknüpfen|Link an existing document/));
    const shown = await dialog();
    const address = shown.querySelector('input[type="url"]') as HTMLElement;
    await user.click(address);
    await user.paste("123");
    // Its error comes once the field is left.
    await user.tab();
    return shown;
  },
  "the compare dialog": async (language) => {
    const { user } = await open(
      `/r/${encodeURIComponent(SCENARIO)}/instructions/changes`,
      language,
    );
    await user.click(press(/Texte von .* vergleichen|Compare the texts of/));
    const shown = await dialog();
    await within(shown).findByText("Im Fax.");
    return shown;
  },
  "the keep-or-delete question": async (language) => {
    const { container } = render(
      <I18nextProvider i18n={"i18n" in language ? language.i18n : createI18n("en")}>
        <QueryClientProvider client={createQueryClient()}>
          <LastDocumentsQuestion
            documents={[{ key: BESTELLEN, name: "Bestellen im ERP" }]}
            answers={{}}
            onAnswer={() => {}}
          />
        </QueryClientProvider>
      </I18nextProvider>,
    );
    return container;
  },
};

describe.each(Object.keys(PLACES) as Place[])("%s", (name) => {
  const show = PLACES[name];
  test("has no text of its own in the code", async () => {
    const root = await show({ i18n: markedI18n() });
    expect(root.textContent).toContain("⟦");
    expect(unmarkedTexts(root, DATA)).toEqual([]);
  });

  test("reads in English", async () => {
    const text = (await show({ locale: "en" })).textContent;
    for (const said of ENGLISH[name]) expect(text).toContain(said);
  });
});
