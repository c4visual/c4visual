// No hard-coded strings in the diagnostics list and the upload dialog: every text comes from
// `@c4visual/i18n` (ui and diagnostics marked), the rest is company data, codes and paths. Diagnostic messages
// are rendered by `@c4visual/diagnostic-text` from the resources themselves, not through
// i18next, so they cannot be marked: they must be exactly the shared renderer's text.
import type { Audience } from "@c4visual/api-contract";
import { type LocaleResources, resources } from "@c4visual/i18n";
import { screen, within } from "@testing-library/react";
import { createInstance } from "i18next";
import { initReactI18next } from "react-i18next";
import { describe, expect, test } from "vitest";
import { diagnosticLabels, diagnosticMessage } from "../src/features/diagnostics/render";
import { json, renderApp, session } from "./helpers";
import { CODE_NAMES } from "./marked-i18n";
import { DIAGNOSTICS, MODEL, REF_ERROR, reviewRoutes, uploadPreview } from "./review-fixtures";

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

/** Company data, codes, paths and ids that the page shows as they are. */
const DATA =
  /^(?:main|DM|C4visual|C4V-[A-Z]+-\d{3}|[a-z_][a-z0-9_]*(?:\.[a-z0-9_]+)*|[\w./-]+\.(?:c4v|bpmn|zip)(?::\d+)?|departments\/[a-z_]+|[a-z_]+[/.]|c4v:\d+|Qualitätsprüfung|Lieferantenbewertung\.xlsx|Messeleads|CRM|ERP|Order-to-Cash|Einkauf|Vertrieb)$/;

const AUDIENCES: readonly Audience[] = ["management", "keyuser", "expert"];

/** The German messages of the fixture diagnostics, in every audience. */
const MESSAGES: ReadonlySet<string> = new Set(
  AUDIENCES.flatMap((audience) =>
    [...DIAGNOSTICS, REF_ERROR].map((diagnostic) =>
      diagnosticMessage("de", diagnostic, diagnosticLabels(MODEL, audience)),
    ),
  ),
);

function unmarkedTexts(root: HTMLElement): string[] {
  const found: string[] = [];
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent?.trim() ?? "";
    const known =
      text.includes("⟦") || DATA.test(text) || MESSAGES.has(text) || CODE_NAMES.has(text);
    if (/\p{L}/u.test(text) && !known) found.push(text);
  }
  for (const element of root.querySelectorAll("[aria-label], [title], [placeholder]")) {
    for (const attribute of ["aria-label", "title", "placeholder"]) {
      const value = element.getAttribute(attribute);
      if (value !== null && /\p{L}/u.test(value) && !value.includes("⟦")) found.push(value);
    }
  }
  return found;
}

describe("no hard-coded strings in review pages", () => {
  test("the diagnostics list in Management and Expert mode", async () => {
    const { user } = await renderApp({
      i18n: markedI18n(),
      url: "/r/main/diagnostics",
      routes: reviewRoutes(),
    });
    await screen.findByRole("table");
    expect(unmarkedTexts(document.body)).toEqual([]);

    await user.click(screen.getByRole("button", { name: /⟦Expert⟧/ }));
    expect(unmarkedTexts(document.body)).toEqual([]);
  });

  test("the upload dialog: picking files and the preview", async () => {
    // An admin in Key-User mode: Management mode offers no upload.
    localStorage.setItem("c4v.audience.u-dirk", "keyuser");
    const { user } = await renderApp({
      i18n: markedI18n(),
      url: "/r/main/diagnostics",
      session: session({ role: "admin" }),
      routes: reviewRoutes({
        stage: () => json(201, uploadPreview({ diagnostics: [REF_ERROR], canCommit: false })),
      }),
    });
    await screen.findByRole("table");
    await user.click(screen.getByRole("button", { name: /Hochladen/ }));
    const dialog = screen.getByRole("dialog");
    const input = dialog.querySelector<HTMLInputElement>('input[type="file"]');
    if (input === null) throw new Error("no file input");
    await user.upload(input, new File(["x"], "vertrieb.c4v"));
    expect(unmarkedTexts(document.body)).toEqual([]);

    await user.click(within(dialog).getByRole("button", { name: /Prüfen/ }));
    await within(dialog).findByRole("table");
    expect(unmarkedTexts(document.body)).toEqual([]);
  });
});
