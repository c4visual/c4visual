// „Anleitungen“ and „Betroffene Dokumente“ off their first path (#633): a list that fails, a choice remembered that nobody
// offers any more, the order of rows that stand alike, and a document with many reasons.
import type { AffectedDocumentsResponse } from "@c4visual/api-contract";
import { screen, within } from "@testing-library/react";
import { expect, test } from "vitest";
import { affectedRows } from "../src/features/documents/affected-documents";
import { createI18n } from "../src/i18n";
import {
  DOCUMENT_COMMIT,
  DOCUMENT_WORKSPACE,
  documentResult,
  documentRoutes,
  failed,
} from "./document-fixtures";
import { json, renderApp, session } from "./helpers";

type Entry = AffectedDocumentsResponse["documents"][number];
const entry = (name: string, more: Partial<Entry> = {}): Entry => ({
  document: `document:einkauf.${name.toLowerCase()}` as Entry["document"],
  name,
  documentKind: "work_instruction",
  department: "org:einkauf",
  departmentName: "Einkauf",
  places: [{ target: "process:p2p", name: "Purchase-to-Pay" }],
  reasons: [{ reason: "text" }],
  state: "ready",
  proposal: null,
  ...more,
});
const answer = (documents: Entry[]): AffectedDocumentsResponse => ({
  from: "a".repeat(40),
  fromCommittedAt: "2026-12-01T08:00:00.000Z",
  commit: DOCUMENT_COMMIT,
  documents,
  processes: [],
});

const open = (url: string, affected: () => Response = failed) =>
  renderApp({
    url,
    session: session({ role: "viewer" }),
    workspace: DOCUMENT_WORKSPACE,
    routes: (request) =>
      request.url.startsWith("/api/v1/compare/documents") ? affected() : documentRoutes()(request),
  });
const CHANGES = `/r/${encodeURIComponent("scenario/erp-2027")}/instructions/changes`;

test.each([
  ["an error", failed, "Der Vergleich ließ sich nicht laden. Bitte erneut versuchen."],
  [
    "a scenario that was archived",
    () => json(404, { code: "ref_not_found", message: "", details: { ref: "scenario/alt" } }),
    "Den Stand scenario/alt gibt es nicht.",
  ],
])("„Betroffene Dokumente“ says why its list does not load: %s", async (_, affected, text) => {
  await open(`${CHANGES}?compare=scenario%2Falt`, affected);
  const panel = within(await screen.findByRole("region", { name: "Betroffene Dokumente" }));
  expect((await panel.findByRole("alert")).textContent).toBe(text);
  // A failure is no „nothing is affected“.
  expect(screen.queryByText("Die Änderung betrifft kein Dokument.")).toBeNull();
  // Another version can still be chosen.
  expect(screen.getByRole("button", { name: /Vergleichen mit/ })).toBeDefined();
});

test("a remembered department and role that are gone narrow nothing", async () => {
  const remembered = (choice: object) =>
    localStorage.setItem("c4v.instructions", JSON.stringify(choice));
  remembered({ department: "org:telefax", role: "role:telefax.bote" });
  const gone = await open("/r/main/instructions");
  expect(await screen.findByRole("link", { name: "Bestellen im ERP" })).toBeDefined();
  expect(screen.getByLabelText<HTMLSelectElement>("Abteilung").value).toBe("");
  expect(screen.getByLabelText<HTMLSelectElement>("Rolle").value).toBe("");
  expect(gone.router.state.location.search).toEqual({});
  gone.unmount();
  // One that is there still does.
  remembered({ department: "org:lager", role: "role:telefax.bote" });
  await open("/r/main/instructions");
  expect((await screen.findByLabelText<HTMLSelectElement>("Abteilung")).value).toBe("org:lager");
  expect(screen.queryByRole("link", { name: "Bestellen im ERP" })).toBeNull();
});

test("rows of one state stand by department, then by process, then by name", () => {
  const t = createI18n("de").t as unknown as Parameters<typeof affectedRows>[0];
  const at = (name: string) => ({ places: [{ target: "process:p2p", name }] }) as Partial<Entry>;
  // Each row but the last goes before the one above it, for one reason only.
  const rows = affectedRows(
    t,
    answer([
      entry("A", { departmentName: "Vertrieb", ...at("Anfrage") }),
      entry("B", { departmentName: "Einkauf", ...at("Wareneingang") }),
      entry("Ä2", { departmentName: "Einkauf", ...at("Bestellen") }),
      entry("Ä10", { departmentName: "Einkauf", ...at("Bestellen") }),
      entry("Z", { departmentName: "Einkauf", ...at("Bestellen") }),
      entry("Ä1", { departmentName: "Einkauf", ...at("Bestellen") }),
    ]),
    documentResult.model,
    "main",
    new Intl.Collator("de", { numeric: true }).compare,
  );
  expect(rows.map(({ name }) => name)).toEqual(["Ä1", "Ä2", "Ä10", "Z", "B", "A"]);
});

test("of six reasons four are shown until somebody asks for the rest; five stand in full", async () => {
  const reasons = (count: number): Entry["reasons"] =>
    Array.from({ length: count }, (_, index) => ({
      reason: "element",
      target: "element:erp",
      name: `System ${index + 1}`,
    }));
  const { user } = await open(CHANGES, () =>
    json(
      200,
      answer([entry("Sechs", { reasons: reasons(6) }), entry("Fuenf", { reasons: reasons(5) })]),
    ),
  );
  await screen.findByRole("table", { name: "Betroffene Dokumente" });
  const row = (name: string) =>
    document.querySelector(`[data-affected="document:einkauf.${name}"]`) as HTMLElement;
  const shown = (name: string) => within(row(name)).getAllByRole("listitem").length;
  expect(shown("fuenf")).toBe(5);
  expect(within(row("fuenf")).queryByRole("button")).toBeNull();
  expect(shown("sechs")).toBe(4);
  const more = within(row("sechs")).getByRole("button", { name: "2 weitere Änderungen" });
  expect(more.getAttribute("aria-expanded")).toBe("false");
  await user.click(more);
  expect(shown("sechs")).toBe(6);
  expect(within(row("sechs")).getByText("System 6 wurde geändert.")).toBeDefined();
  await user.click(within(row("sechs")).getByRole("button", { name: "Weniger zeigen" }));
  expect(shown("sechs")).toBe(4);
});
