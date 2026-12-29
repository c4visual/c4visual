// „Testfälle entwerfen“ (#578) in the app: where it is offered, what the notice names, that nothing starts before it is confirmed,
// picking, correcting and saving all chosen cases as one proposal, and that a reload loses nothing that has cost tokens.
import type {
  PreviewEditsRequest,
  TestCaseDraft,
  TestCaseDraftBasis,
  TestCaseDraftResult,
} from "@c4visual/api-contract";
import { applyOperations, type CompileResult, compile } from "@c4visual/engine";
import { diff, documentFileOf } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { guardDrafts, memoryDraftAdapter } from "../src/lib/drafts";
import {
  type ApiRequest,
  apiErrorResponse,
  currentPath,
  json,
  REFS,
  renderApp,
  session,
} from "./helpers";
import { markedI18n, unmarkedTexts } from "./marked-i18n";
import { proposal } from "./proposal-fixtures";
import { previewSettled } from "./settle";
import { withoutLayout } from "./write-document-fixtures";

const COMMIT = "2".repeat(40);
const ID = "11111111-1111-4111-8111-111111111111";
const PAGE = "/r/main/instructions/test-cases?process=process%3Aannehmen";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  process annehmen "Ware annehmen" {
    step scannen "Scannen" { manual }
    step buchen "Buchen" { manual }
  }
}
`,
  ],
]);
let result: CompileResult;
let layout: () => void;
beforeAll(async () => {
  result = await compile(FILES);
  layout = withoutLayout();
});
afterAll(() => layout());

const VERSION: Omit<TestCaseDraftResult, "cases"> = {
  commit: COMMIT,
  steps: [
    { id: "scannen", name: "Scannen" },
    { id: "buchen", name: "Buchen" },
  ],
  coverage: {
    steps: 2,
    untested: [
      { id: "scannen", name: "Scannen" },
      { id: "buchen", name: "Buchen", branch: "ja" },
    ],
    wholeProcess: [],
    branches: [
      { id: "ja", kind: "choice", at: { id: "G", name: "Vollständig?" }, name: "Ja" },
      { id: "nein", kind: "choice", at: { id: "G", name: "Vollständig?" }, name: "Nein" },
    ],
    uncheckedBranches: ["nein"],
    branchesKnown: true,
  },
  documents: [
    { key: "document:lager.scan", name: "Ware scannen", source: "instruction" },
    { key: "document:lager.alt", name: "Ware scannen", source: "instruction", missing: "size" },
    {
      key: "document:qs.pruefen",
      name: "Ware prüfen",
      source: "instruction",
      calledProcesses: ["Wareneingangsprüfung"],
    },
    {
      key: "document:qs.sperren",
      name: "Ware sperren",
      source: "instruction",
      calledProcesses: ["Wareneingangsprüfung", "Sperrlager"],
      missing: "size",
    },
  ],
};
const CASES: TestCaseDraftResult["cases"] = [
  {
    name: "Vollständige Lieferung",
    kind: "normal",
    steps: ["scannen", "buchen"],
    branches: ["ja"],
    initial: "",
    data: "",
    rows: [
      { action: "Scannen", expected: "Menge steht da", open: false, source: "document:lager.scan" },
    ],
  },
  {
    name: "Barcode unlesbar",
    kind: "exception",
    steps: ["scannen"],
    branches: [],
    initial: "",
    data: "",
    rows: [{ action: "Scannen", expected: "Welche Meldung?", open: true }],
  },
  {
    name: "Bleibt weg",
    kind: "exception",
    steps: ["buchen"],
    branches: [],
    initial: "",
    data: "",
    rows: [{ action: "Buchen", expected: "", open: true }],
  },
];
const draftOf = (change: Partial<TestCaseDraft> = {}): TestCaseDraft => ({
  id: ID,
  ref: "main",
  process: "process:annehmen",
  state: "ready",
  createdAt: "2026-11-14T08:00:00.000Z",
  expiresAt: "2026-11-15T07:00:00.000Z",
  failure: null,
  result: { ...VERSION, cases: CASES },
  ...change,
});

function server(
  options: {
    readonly draft?: TestCaseDraft;
    readonly blocked?: TestCaseDraftBasis["blocked"];
    readonly answer?: (request: ApiRequest) => Response | undefined;
    /** What the page is told first, over what the tests below change. */
    readonly basis?: () => Partial<TestCaseDraftBasis>;
  } = {},
) {
  let { draft } = options;
  const sent: { readonly method: string; readonly url: string; readonly body: unknown }[] = [];
  const own = "/api/v1/refs/main/processes/process%3Aannehmen/test-case-draft";
  const routes = async (request: ApiRequest): Promise<Response | undefined> => {
    const { method, url, body } = request;
    const answer = options.answer?.(request);
    if (answer !== undefined) return answer;
    if (url.startsWith(own) && method === "GET")
      return json(200, {
        ...VERSION,
        blocked: options.blocked ?? null,
        draft: draft ?? null,
        others: [],
        ...options.basis?.(),
      });
    if (url.endsWith("/edits/preview")) {
      const applied = await applyOperations(FILES, (body as PreviewEditsRequest).operations, {
        documents: ((body as PreviewEditsRequest).extraChanges?.upsert ?? []).map(
          ({ path, content }) => documentFileOf(path, content),
        ),
      });
      if (!applied.ok) throw new Error(JSON.stringify(applied));
      return json(200, {
        baseCommit: COMMIT,
        planHash: applied.planHash,
        files: [...applied.files.keys()].map((path) => ({ path, change: "modified" })),
        changes: diff(result.model, applied.result.model, {}),
        renamedKeys: {},
        introduced: [...applied.introduced],
        resolved: [...applied.resolved],
        names: {},
        parents: {},
        steps: {},
        summaries: [...applied.summaries],
        canSubmit: true,
      });
    }
    if (method !== "GET") sent.push({ method, url, body });
    if (url === own) {
      draft = draftOf({ state: "running", result: null });
      return json(200, draft);
    }
    if (url === `/api/v1/test-case-drafts/${ID}`) {
      if (method === "DELETE") {
        draft = undefined;
        return new Response(null, { status: 204 });
      }
      return draft === undefined
        ? apiErrorResponse(404, "document_draft_not_found")
        : json(200, draft);
    }
    if (url === "/api/v1/document-ai-texts") return new Response(null, { status: 204 });
    if (url.startsWith("/api/v1/proposals") && method === "POST")
      return json(201, proposal(41, { origin: "form" }));
    return undefined;
  };
  return {
    sent,
    routes,
    finish: () => {
      draft = draftOf();
    },
  };
}

const open = (
  url: string,
  { routes }: Pick<ReturnType<typeof server>, "routes">,
  more: {
    readonly on?: boolean;
    readonly role?: "viewer";
    readonly locale?: "de" | "en";
    readonly drafts?: ReturnType<typeof guardDrafts>;
    readonly i18n?: ReturnType<typeof markedI18n>;
  } = {},
) => {
  const { on = true, role = "keyuser", ...rest } = more;
  return renderApp({
    url,
    session: session({
      role,
      departments: role === "keyuser" ? ["org:lager"] : [],
      aiUses: { documentDrafts: on, processDrafts: false },
    }),
    refs: [...REFS],
    workspace: { result, files: FILES, commit: COMMIT },
    routes,
    ...rest,
  });
};
const button = (name: string) => screen.findByRole<HTMLButtonElement>("button", { name });
const CONFIRM =
  "Diese Texte enthalten keine Personen- oder Kundendaten, die ich nicht weitergeben darf.";
const textOf = (selector: string) =>
  [...document.querySelectorAll(selector)].map((item) => item.textContent);

describe("asking for test cases", () => {
  test("what is open by the rule, every document by name, and nothing starts before it is confirmed", async () => {
    const at = server();
    const { user } = await open(PAGE, at);
    const start = await button("Testfälle vorschlagen lassen");
    expect(start.disabled).toBe(true);
    expect(screen.getByText("Ohne Testfall: 2 von 2 Schritten")).toBeTruthy();
    expect(textOf("[data-untested-step]")).toEqual(["Scannen", "Buchen (Vollständig? Ja)"]);
    expect(textOf("[data-unchecked-branches]")).toEqual([
      "Nicht geprüft: Vollständig? Nein. Diese Zweige haben keinen eigenen Schritt.",
    ]);
    expect(textOf("[data-ai-sent] li")).toEqual([
      "der Prozess mit seinen Schritten, Zweigen, Rollen, Systemen, Daten und Schnittstellen und den Namen verknüpfter Prozesse",
      "der Text von „Ware scannen“",
      "der Text von „Ware prüfen“ aus dem Prozess „Wareneingangsprüfung“, den ein Schritt aufruft",
    ]);
    expect(textOf("[data-ai-left-out] li")).toEqual([
      "Text von „Ware scannen (2)“: zu lang, die Texte zusammen passen nicht hinein",
      "Text von „Ware sperren“ aus Prozessen, die Schritte aufrufen (Wareneingangsprüfung und Sperrlager): zu lang, die Texte zusammen passen nicht hinein",
    ]);
    expect(at.sent).toEqual([]);

    await user.click(screen.getByRole("checkbox", { name: CONFIRM }));
    await user.click(start);
    expect(await screen.findByText("Testfälle werden entworfen …")).toBeTruthy();
    expect(at.sent).toEqual([
      {
        method: "POST",
        url: "/api/v1/refs/main/processes/process%3Aannehmen/test-case-draft",
        // What the notice named, and nothing it left out.
        body: {
          commit: COMMIT,
          named: ["document:lager.scan", "document:qs.pruefen"],
          locale: "de",
          confirmed: true,
        },
      },
    ]);
    await user.click(await button("Abbrechen"));
    expect(await button("Testfälle vorschlagen lassen")).toBeTruthy();
    expect(at.sent.at(-1)?.method).toBe("DELETE");
  });

  test("the process moved on: nothing was sent, and the notice is confirmed anew", async () => {
    const at = server({
      answer: ({ method, url }) =>
        method === "POST" && url.endsWith("/test-case-draft")
          ? apiErrorResponse(409, "ref_changed")
          : undefined,
    });
    const { user } = await open(PAGE, at);
    const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: CONFIRM });
    await user.click(box);
    await user.click(await button("Testfälle vorschlagen lassen"));
    expect((await screen.findByRole("alert")).textContent).toContain("inzwischen geändert");
    expect(box.checked).toBe(false);
  });

  test("a used up limit and a failure are told", async () => {
    await open(
      PAGE,
      server({
        blocked: "month",
        draft: draftOf({ state: "failed", result: null, failure: { reason: "refusal" } }),
      }),
    );
    expect((await button("Testfälle vorschlagen lassen")).disabled).toBe(true);
    expect(screen.getByText(/haben ihre Monatsgrenze erreicht/)).toBeTruthy();
    expect(screen.getByText(/Prüfen Sie, was in den Texten steht/)).toBeTruthy();
  });

  test.each([
    ["switched off", { on: false }, "Entwürfe mit KI sind ausgeschaltet."],
    ["who may not write there", { role: "viewer" }, /Sie können hier keine Testfälle entwerfen/],
  ] as const)("not offered: %s", async (_, more, text) => {
    const at = server();
    await open(PAGE, at, more);
    expect(await screen.findByText(text)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Testfälle vorschlagen lassen" })).toBeNull();
  });
});

describe("picking, correcting and saving", () => {
  test("nothing is picked beforehand; the chosen ones become one proposal, marked before it is sent", async () => {
    const at = server({ draft: draftOf() });
    const { user, router } = await open(PAGE, at);
    const boxes = await screen.findAllByRole<HTMLInputElement>("checkbox");
    expect(boxes.map(({ checked }) => checked)).toEqual([false, false, false]);
    expect(textOf("[data-proposed-case]")[0]).toContain(
      "Weg: Scannen → Buchen (Vollständig? Ja)Ergebnisse aus: Ware scannen",
    );
    expect(textOf("[data-proposed-case]")[1]).toContain("1 Ergebnis offen");
    for (const name of [/Vollständige Lieferung/, /Barcode unlesbar/])
      await user.click(screen.getByRole("checkbox", { name }));
    await user.click(await button("2 Testfälle bearbeiten"));

    const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
    await user.clear(name);
    expect((await button("Speichern …")).disabled).toBe(true);
    expect(screen.getByText("Geben Sie jedem Testfall einen Namen")).toBeTruthy();
    await user.click(name);
    await user.paste("Alles da");
    await user.click(await button("Speichern …"));
    const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
    await previewSettled();
    // Which of the two: the text behind the dialog shows one of them only.
    expect(dialog.getByText("1 Punkt ist noch offen, in „Barcode unlesbar“.")).toBeTruthy();
    expect(dialog.getByDisplayValue("2 Testfälle für „Ware annehmen“")).toBeTruthy();
    expect(at.sent).toEqual([]);
    await user.click(dialog.getByRole("button", { name: /Vorschlag/ }));
    await waitFor(() => expect(at.sent.length).toBeGreaterThanOrEqual(3));

    const [mark, saved, gone] = at.sent;
    expect(mark?.url).toBe("/api/v1/document-ai-texts");
    const { texts } = (mark?.body ?? {}) as { texts: { document: string; text: string }[] };
    expect(texts.map(({ document }) => document)).toEqual([
      "document:lager.alles_da",
      "document:lager.barcode_unlesbar",
    ]);
    expect(saved?.body).toMatchObject({ title: "2 Testfälle für „Ware annehmen“" });
    const { operations, extraChanges } = (saved?.body ?? {}) as {
      operations: { op: string; name: string }[];
      extraChanges: { upsert: { path: string; content: string }[] };
    };
    expect(operations.map(({ op, name }) => [op, name])).toEqual([
      ["addDocument", "Alles da"],
      ["addDocument", "Barcode unlesbar"],
    ]);
    // What is marked is what is saved, text for text.
    expect(extraChanges.upsert.map(({ content }) => content)).toEqual(
      texts.map(({ text }) => text),
    );
    expect(extraChanges.upsert[1]?.content).toContain("| Scannen | Offen: Welche Meldung? |");
    expect(gone).toMatchObject({ method: "DELETE", url: `/api/v1/test-case-drafts/${ID}` });
    await user.click(
      (await screen.findAllByRole("button", { name: "Schließen" }))[0] as HTMLElement,
    );
    await waitFor(() => expect(currentPath(router)).toBe("/r/main/process/annehmen"));
  });

  test("one test case keeps the title of its own change", async () => {
    const { user } = await open(PAGE, server({ draft: draftOf() }));
    await user.click(await screen.findByRole("checkbox", { name: /Barcode unlesbar/ }));
    await user.click(await button("1 Testfall bearbeiten"));
    await user.click(await button("Speichern …"));
    const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
    await previewSettled();
    expect(dialog.getByText("1 Punkt ist noch offen.")).toBeTruthy();
    expect(dialog.getByDisplayValue(/^Dokument „Barcode unlesbar“/)).toBeTruthy();
  });

  test("the answer and the corrections are there again after a reload, also when the server has deleted the draft", async () => {
    const adapter = memoryDraftAdapter();
    const drafts = guardDrafts(() => adapter);
    const first = await open(PAGE, server({ draft: draftOf() }), { drafts });
    await first.user.click(await screen.findByRole("checkbox", { name: /Barcode unlesbar/ }));
    await first.user.click(await button("1 Testfall bearbeiten"));
    const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
    await first.user.type(name, " 2");
    first.unmount();

    const { user } = await open(PAGE, server(), { drafts });
    const again = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
    expect(again.value).toBe("Barcode unlesbar 2");
    await user.click(await button("Zurück zur Auswahl"));
    expect(await screen.findAllByRole("checkbox")).toHaveLength(3);
  });

  test("the last one taken out leads back to the list; discarding is asked first", async () => {
    const at = server({ draft: draftOf() });
    const { user } = await open(PAGE, at);
    await user.click(await screen.findByRole("checkbox", { name: /Barcode unlesbar/ }));
    await user.click(await button("1 Testfall bearbeiten"));
    await user.click(await button("Entfernen: Barcode unlesbar"));
    await user.click(await button("Vorschläge verwerfen"));
    const dialog = within(await screen.findByRole("dialog", { name: "Vorschläge verwerfen?" }));
    expect(at.sent).toEqual([]);
    await user.click(dialog.getByRole("button", { name: "Verwerfen" }));
    expect(await button("Testfälle vorschlagen lassen")).toBeTruthy();
    expect(at.sent.map(({ method }) => method)).toEqual(["DELETE"]);
  });

  test("no further case is an answer", async () => {
    await open(PAGE, server({ draft: draftOf({ result: { ...VERSION, cases: [] } }) }));
    expect(
      await screen.findByText("Die KI hat keinen weiteren Testfall vorgeschlagen."),
    ).toBeTruthy();
  });
});

describe("several tabs, and what is not there any more", () => {
  const editing = async (first: Awaited<ReturnType<typeof open>>) => {
    await first.user.click(await screen.findByRole("checkbox", { name: /Barcode unlesbar/ }));
    await first.user.click(await button("1 Testfall bearbeiten"));
    await first.user.type(await screen.findByRole("textbox", { name: "Name" }), " 2");
  };

  test("a tab in which nobody did anything writes nothing, and shows what another one stores", async () => {
    const adapter = memoryDraftAdapter();
    const a = await open(PAGE, server({ draft: draftOf() }), {
      drafts: guardDrafts(() => adapter),
    });
    await editing(a);
    a.unmount();
    expect(adapter.size()).toBe(1);
    const user = session().user.id;
    const [corrected] = await adapter.list(user);
    if (corrected === undefined) throw new Error("nothing is stored");
    await adapter.replace(user, corrected.ref, undefined);

    // This one opened before, with the bare answer.
    let tell = () => {};
    const quiet = guardDrafts(() => adapter);
    const b = await open(PAGE, server({ draft: draftOf() }), {
      drafts: {
        ...quiet,
        watch: (_user, _ref, listener) => {
          tell = listener;
          return () => {};
        },
      },
    });
    expect(await screen.findAllByRole("checkbox")).toHaveLength(3);
    await adapter.replace(user, corrected.ref, corrected);
    act(() => tell());
    const name = await screen.findByRole<HTMLInputElement>("textbox", { name: "Name" });
    expect(name.value).toBe("Barcode unlesbar 2");
    b.unmount();
    expect(await adapter.list(user)).toEqual([corrected]);
  });

  test("an answer that was only looked at is not stored here: the server has it", async () => {
    const adapter = memoryDraftAdapter();
    const page = await open(PAGE, server({ draft: draftOf() }), {
      drafts: guardDrafts(() => adapter),
    });
    await screen.findAllByRole("checkbox");
    page.unmount();
    expect(adapter.size()).toBe(0);
  });

  test("a running draft that was stopped elsewhere leads back to the start", async () => {
    let asked = 0;
    const running = draftOf({ state: "running", result: null });
    await open(PAGE, server({ basis: () => ({ draft: asked++ === 0 ? running : null }) }));
    expect(await button("Testfälle vorschlagen lassen")).toBeTruthy();
    expect(screen.queryByText("Testfälle werden entworfen …")).toBeNull();
  });

  test("the confirmation is for one version: another list of documents is confirmed anew", async () => {
    let commit = COMMIT;
    const { user, queryClient } = await open(PAGE, server({ basis: () => ({ commit }) }));
    const box = await screen.findByRole<HTMLInputElement>("checkbox", { name: CONFIRM });
    await user.click(box);
    expect(box.checked).toBe(true);
    commit = "3".repeat(40);
    await act(() => queryClient.invalidateQueries({ queryKey: ["test-case-draft-basis"] }));
    await waitFor(() => expect(box.checked).toBe(false));
    expect((await button("Testfälle vorschlagen lassen")).disabled).toBe(true);
  });

  test("a process without steps is told instead of asked about", async () => {
    const coverage = { ...VERSION.coverage, steps: 0, untested: [] };
    await open(PAGE, server({ basis: () => ({ steps: [], coverage }) }));
    expect(await screen.findByText(/hat noch keine Schritte/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Testfälle vorschlagen lassen" })).toBeNull();
    expect(screen.queryByText("Jeder Schritt hat einen Testfall.")).toBeNull();
  });

  test("proposals for other processes are named with their way", async () => {
    const others = [{ id: ID, ref: "scenario/erp" as const, process: "process:annehmen" as const }];
    await open(PAGE, server({ basis: () => ({ others }) }));
    const link = await screen.findByRole("link", { name: /^Ware annehmen \(/ });
    expect(link.getAttribute("href")).toContain("scenario%2Ferp/instructions/test-cases?process=");
  });
});

describe("in both languages", () => {
  const DATA = [
    "main",
    "Ware annehmen",
    ...VERSION.steps.map(({ name }) => name),
    ...VERSION.documents.map(({ name }) => name),
    ...VERSION.coverage.branches.map(({ at, name }) => `${at?.name} ${name}`),
    ...CASES.map(({ name }) => name),
    "Lager",
    "Welche Meldung?",
    "Menge steht da",
  ];

  test("every text of the page comes from the resources", async () => {
    const i18n = markedI18n();
    const app = await open(PAGE, server(), { i18n });
    await waitFor(() => expect(document.querySelector("[data-ai-sent]")).not.toBeNull());
    const main = () => document.querySelector("main") as HTMLElement;
    expect(unmarkedTexts(main(), DATA)).toEqual([]);
    app.unmount();
    const { user } = await open(PAGE, server({ draft: draftOf() }), { i18n });
    const [first] = await screen.findAllByRole("checkbox");
    expect(unmarkedTexts(main(), DATA)).toEqual([]);
    await user.click(first as HTMLElement);
    await user.click(screen.getAllByRole("button", { name: /1/ }).at(-1) as HTMLElement);
    await waitFor(() => expect(document.querySelector("[data-written-case]")).not.toBeNull());
    // The headings of the text itself are written in the language of the page, as the template's are.
    expect(
      unmarkedTexts(document.querySelector("[data-written-case]") as HTMLElement, DATA),
    ).toEqual([]);
  });

  test("in English", async () => {
    await open(PAGE, server({ draft: draftOf() }), { locale: "en" });
    expect(await screen.findByText("Without a test case: 2 of 2 steps")).toBeTruthy();
    expect(textOf("[data-proposed-case]")[1]).toContain("Exception");
    expect(textOf("[data-proposed-case]")[0]).toContain("Path: Scannen → Buchen (Vollständig? Ja)");
  });
});
