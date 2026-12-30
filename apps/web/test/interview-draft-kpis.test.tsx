// The interview's „Entwurf“ for drafted KPIs, reports and fields: each in its own card in
// the chat and in the confirmation, built by the real compile and edit pipeline; a field shows and
// corrects only what a key user sets (ADR-0041).
import {
  type InterviewConfirmation,
  InterviewDraftPreview,
  type InterviewWriter,
} from "@c4visual/api-contract";
import { applyOperations, compile } from "@c4visual/engine";
import { allElements, type InterviewOperation } from "@c4visual/model";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { afterEach, expect, test, vi } from "vitest";
import { InterviewConfirmationPanel } from "../src/features/interviews/confirmation-panel";
import { type DraftSelection, InterviewDraftCards } from "../src/features/interviews/draft-cards";
import { DraftCorrection } from "../src/features/interviews/draft-correction";
import { draftedFields } from "../src/features/interviews/draft-fields";
import type { InterviewReviewState } from "../src/features/interviews/use-review";
import { createI18n } from "../src/i18n";
import { json } from "./helpers";

const BASE = new Map([
  ["c4visual.json", '{"dslVersion":"0"}'],
  [
    "catalog/main.c4v",
    'company demo "Demo" {} system erp "ERP" { owner sales } transactionData order "Order" { field number "Order number" { key type text } }',
  ],
  [
    "departments/sales/sales.c4v",
    'department sales "Sales" { role clerk "Clerk" { uses erp } process check "Review" { step capture "Capture" { system erp writes order } } }',
  ],
]);
const OPERATIONS: readonly InterviewOperation[] = [
  {
    op: "addMeasure",
    department: "org:sales",
    id: "order_intake",
    name: "Order intake",
    description: "Orders confirmed per week, without cancellations.",
    unit: "orders",
    target: "at least 40",
    aliases: ["Intake"],
  },
  {
    op: "addReport",
    department: "org:sales",
    id: "weekly_sales",
    name: "Weekly sales report",
    system: "element:erp",
    measures: ["measure:order_intake"],
    recipients: ["role:sales.clerk"],
    schedule: "every Monday",
    description: "The week's intake for the team meeting.",
    aliases: ["Sales weekly"],
  },
  {
    op: "addField",
    data: "data:order",
    id: "rush",
    name: "Order kind",
    description: "Whether the order is a standard or a rush order.",
    values: [
      { code: "S", label: "Standard" },
      { code: "R", label: "Rush" },
    ],
  },
  { op: "setElementField", element: "field:order.number", description: "Given by the ERP." },
];
const base = await compile(BASE);
const planned = await applyOperations(BASE, OPERATIONS, {
  base,
  interview: { department: "org:sales" },
});
if (!planned.ok || planned.introduced.some((finding) => finding.severity === "error"))
  throw new Error(`Invalid KPI draft fixture: ${JSON.stringify(planned)}`);
const elements = allElements(planned.result.model);
const PREVIEW = InterviewDraftPreview.parse({
  baseCommit: "a".repeat(40),
  planHash: planned.planHash,
  department: "org:sales",
  elements: elements.filter((element) => element.provenance.file.startsWith("departments/sales/")),
  catalog: elements
    .filter((element) => element.provenance.file.startsWith("catalog/"))
    .map(({ key, kind, name }) => ({ key, kind, name })),
  stepSequences: planned.result.stepSequences,
  diagnostics: [],
  bpmn: [],
});
const SUMMARIES = planned.summaries;
const WRITER: InterviewWriter = { token: "w".repeat(43), generation: 1 };
const editName = (locale: "de" | "en", name: string) =>
  locale === "de" ? `${name} bearbeiten` : `Edit ${name}`;

afterEach(() => {
  vi.unstubAllGlobals();
});

/** A card of the draft: the panel under its heading. */
const panel = (title: string) => {
  const section = screen.getByRole("heading", { level: 2, name: title }).closest("section");
  if (section === null) throw new Error(`No panel ${title}`);
  return section;
};

function expectCards(locale: "de" | "en", withEdit: boolean) {
  const de = locale === "de";
  const measures = panel(de ? "Kennzahlen" : "KPIs");
  within(measures).getByRole("heading", { name: "Order intake" });
  within(measures).getByText(de ? "orders · Ziel: at least 40" : "orders · Target: at least 40");
  within(measures).getByText("Orders confirmed per week, without cancellations.");
  within(measures).getByText(de ? "Auch genannt: Intake" : "Also called: Intake");
  const reports = panel(de ? "Berichte" : "Reports");
  within(reports).getByRole("heading", { name: "Weekly sales report" });
  within(reports).getByText("ERP · every Monday");
  within(reports).getByText(de ? "Zeigt: Order intake" : "Shows: Order intake");
  within(reports).getByText(de ? "Für: Clerk" : "For: Clerk");
  within(reports).getByText(de ? "Auch genannt: Sales weekly" : "Also called: Sales weekly");
  const fields = panel(de ? "Felder" : "Fields");
  within(fields).getByRole("heading", { name: "Order kind" });
  within(fields).getByText("Whether the order is a standard or a rush order.");
  within(fields).getByText(de ? "Werte: S, R" : "Values: S, R");
  within(fields).getByRole("heading", { name: "Order number" });
  within(fields).getByText("Given by the ERP.");
  expect(within(fields).getAllByText("Order")).toHaveLength(2);
  for (const [region, name] of [
    [measures, "Order intake"],
    [reports, "Weekly sales report"],
    [fields, "Order kind"],
    [fields, "Order number"],
  ] as const)
    expect(within(region).queryByRole("button", { name: editName(locale, name) }) !== null).toBe(
      withEdit,
    );
}

test("a catalog field the draft only touches elsewhere has no known meaning", () => {
  const [field] = draftedFields(PREVIEW, [
    { op: "setElementField", params: { element: "field:order.rush", aliases: ["Express"] } },
  ]);
  expect(field?.descriptionKnown).toBe(false);
});

test("the fields come from the summaries, named by the draft's catalog, a later one replacing", () => {
  expect(draftedFields(PREVIEW, SUMMARIES)).toEqual([
    {
      key: "field:order.rush",
      name: "Order kind",
      object: "data:order",
      descriptionKnown: true,
      description: "Whether the order is a standard or a rush order.",
      values: [{ code: "S" }, { code: "R" }],
      aliases: [],
      caveats: [],
    },
    {
      key: "field:order.number",
      name: "Order number",
      object: "data:order",
      descriptionKnown: true,
      description: "Given by the ERP.",
      values: [],
      aliases: [],
      caveats: [],
    },
  ]);
  const removed = draftedFields(PREVIEW, [
    ...SUMMARIES,
    {
      op: "setElementField",
      params: { element: "field:order.rush", removed: ["description"] },
    },
  ]);
  expect(removed[0]?.description).toBeUndefined();
  expect(removed[0]?.values).toEqual([{ code: "S" }, { code: "R" }]);
});

test.each(["de", "en"] as const)(
  "the chat's „Entwurf“ shows a drafted KPI, report and field each in its own card (%s)",
  (locale) => {
    render(
      <I18nextProvider i18n={createI18n(locale)}>
        <InterviewDraftCards
          preview={PREVIEW}
          summaries={SUMMARIES}
          disabled={false}
          onEdit={() => undefined}
        />
      </I18nextProvider>,
    );
    expectCards(locale, true);
  },
);

test.each(["de", "en"] as const)(
  "the confirmation shows the frozen KPI, report and field cards, read-only (%s)",
  (locale) => {
    const confirmation: InterviewConfirmation = {
      id: "00000000-0000-4000-8000-000000002084",
      revision: 3,
      baseCommit: "a".repeat(40),
      planHash: planned.planHash,
      confirmationHash: "b".repeat(64),
      createdAt: "2026-12-01T12:00:00.000Z",
      confirmedAt: null,
      summaries: [...SUMMARIES],
      openPoints: [],
      processSummaries: [],
      freeText: [],
      preview: PREVIEW,
    };
    const review = {
      confirmation,
      submission: null,
      error: undefined,
      busy: false,
      uncertain: false,
      prepare: async () => undefined,
      send: async () => undefined,
      check: async () => undefined,
      back: async () => undefined,
    } as unknown as InterviewReviewState;
    render(
      <I18nextProvider i18n={createI18n(locale)}>
        <InterviewConfirmationPanel review={review} writable revision={3} />
      </I18nextProvider>,
    );
    expectCards(locale, false);
  },
);

function Harness(props: { readonly onSaved: () => Promise<void> }) {
  const [selection, setSelection] = useState<DraftSelection>();
  return (
    <>
      <InterviewDraftCards
        preview={PREVIEW}
        summaries={SUMMARIES}
        disabled={false}
        onEdit={setSelection}
      />
      {selection && (
        <DraftCorrection
          id="00000000-0000-4000-8000-000000002084"
          selected={{ selection, revision: 3, operationCount: SUMMARIES.length }}
          preview={PREVIEW}
          writer={WRITER}
          revision={3}
          disabled={false}
          onClose={() => setSelection(undefined)}
          onSaved={props.onSaved}
          onForbidden={() => undefined}
        />
      )}
    </>
  );
}

test.each(["de", "en"] as const)(
  "a field's correction offers its meaning only, never type, key, references or leading system (%s)",
  async (locale) => {
    const user = userEvent.setup();
    const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
      json(200, { revision: 4, stale: false, preview: PREVIEW, processSummaries: [] }),
    );
    vi.stubGlobal("fetch", fetch);
    const saved = vi.fn(async () => undefined);
    render(
      <I18nextProvider i18n={createI18n(locale)}>
        <Harness onSaved={saved} />
      </I18nextProvider>,
    );
    await user.click(screen.getByRole("button", { name: editName(locale, "Order kind") }));
    const dialog = await screen.findByRole("dialog");
    // One text control, the meaning: no select, checkbox or number for type, key, references,
    // unit or the leading system.
    expect(within(dialog).getAllByRole("textbox")).toHaveLength(1);
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    expect(within(dialog).queryByRole("checkbox")).toBeNull();
    expect(within(dialog).queryByRole("spinbutton")).toBeNull();
    const meaning = within(dialog).getByRole("textbox", {
      name: locale === "de" ? "Beschreibung" : "Description",
    });
    await user.clear(meaning);
    await user.click(meaning);
    await user.paste("Standard or rush.");
    await user.click(
      within(dialog).getByRole("button", {
        name: locale === "de" ? "Korrektur prüfen und übernehmen" : "Check and apply correction",
      }),
    );
    await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
    const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
    expect(body.operations).toEqual([
      { op: "setElementField", element: "field:order.rush", description: "Standard or rush." },
    ]);
  },
);

test("a KPI's correction sets its definition, unit and target as single business statements", async () => {
  const user = userEvent.setup();
  const fetch = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) =>
    json(200, { revision: 4, stale: false, preview: PREVIEW, processSummaries: [] }),
  );
  vi.stubGlobal("fetch", fetch);
  const saved = vi.fn(async () => undefined);
  render(
    <I18nextProvider i18n={createI18n("en")}>
      <Harness onSaved={saved} />
    </I18nextProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Edit Order intake" }));
  const dialog = await screen.findByRole("dialog");
  await user.clear(within(dialog).getByRole("textbox", { name: "Unit" }));
  await user.click(within(dialog).getByRole("textbox", { name: "Unit" }));
  await user.paste("pieces");
  await user.clear(within(dialog).getByRole("textbox", { name: "Target" }));
  await user.click(within(dialog).getByRole("button", { name: "Check and apply correction" }));
  await vi.waitFor(() => expect(saved).toHaveBeenCalledOnce());
  const body = JSON.parse(String(fetch.mock.calls[0]?.[1]?.body));
  expect(body.operations).toEqual([
    { op: "setMeasureField", measure: "measure:order_intake", unit: "pieces" },
    { op: "setMeasureField", measure: "measure:order_intake", target: null },
  ]);
});

/** The correction of the draft's one step, scrolled down as far as it goes. */
async function openStep(answer: () => Response) {
  const process = elements.find((one) => one.kind === "process");
  const step = process?.steps[0];
  if (process === undefined || step === undefined) throw new Error("the fixture has no step");
  const user = userEvent.setup();
  const fetch = vi.fn(async () => answer());
  vi.stubGlobal("fetch", fetch);
  render(
    <I18nextProvider i18n={createI18n("de")}>
      <DraftCorrection
        id="00000000-0000-4000-8000-000000002084"
        selected={{ selection: { kind: "step", process, step }, revision: 3, operationCount: 1 }}
        preview={PREVIEW}
        writer={WRITER}
        revision={3}
        disabled={false}
        onClose={() => undefined}
        onSaved={async () => undefined}
        onForbidden={() => undefined}
      />
    </I18nextProvider>,
  );
  const dialog = within(await screen.findByRole("dialog"));
  const name = dialog.getByRole<HTMLInputElement>("textbox", { name: /^Name/ });
  const body = name.closest(".overflow-y-auto") as HTMLElement;
  const save = async () => {
    body.scrollTop = 300;
    await user.click(dialog.getByRole("button", { name: "Korrektur prüfen und übernehmen" }));
  };
  return { user, dialog, fetch, name, body, save };
}

test("a missing name gets the focus, each time, and nothing is sent", async () => {
  const { user, fetch, name, save } = await openStep(() => json(200, {}));
  await user.clear(name);
  await save();
  expect(name.getAttribute("aria-invalid")).toBe("true");
  expect(document.activeElement).toBe(name);
  await save();
  expect(document.activeElement).toBe(name);
  expect(fetch).not.toHaveBeenCalled();
});

test("so does a field the server refuses", async () => {
  const details = { index: 0, reason: "name_required", params: {} };
  const { user, name, save } = await openStep(() =>
    json(422, { code: "invalid_edit", message: "", details }),
  );
  await user.type(name, " neu");
  await save();
  await vi.waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
  expect(document.activeElement).toBe(name);
});

test("what concerns no field stands at the top, and the window goes there", async () => {
  const { dialog, body, save } = await openStep(() => json(200, {}));
  await save();
  expect(dialog.getByRole("status").textContent).not.toBe("");
  expect(body.scrollTop).toBe(0);
});
