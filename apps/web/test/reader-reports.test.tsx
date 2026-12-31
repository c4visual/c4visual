// Reports of readers (ADR-0052, #572) in the app: who gets the button and where, what is sent and that nothing else is asked for, the line
// everyone sees, the cards of those who answer, and a text about a system written from a report that then closes it.
import {
  mergeSeen,
  type ReaderReport,
  type ReaderReportHelp,
  type SetReaderReportHelpRequest,
} from "@c4visual/api-contract";
import { applyOperations, type CompileResult, compile } from "@c4visual/engine";
import { diff, documentFileOf } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { compiledQuery } from "../src/features/views/compiled";
import {
  type ApiRequest,
  apiErrorResponse,
  json,
  pasteInto,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { proposal } from "./proposal-fixtures";
import { previewSettled, queriesSettled } from "./settle";

const COMMIT = "2".repeat(40);
const OLD = "1".repeat(40);
const SCAN = "departments/lager/anleitungen/scan.md";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    'company muster "Muster" {}\nsystem erp "ERP" {\n  category erp\n  module wm "Lager" {}\n}\nsystem atlas "Zollsystem" {}\ninterface erp_zoll erp -> atlas "Zollmeldung" {\n  protocol manual\n}\n',
  ],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  local system liste "Scanliste" { category spreadsheet }
  process annehmen "Ware annehmen" {
    step scannen "Scannen" { manual }
    step buchen "Buchen" { manual }
  }
  process gezeichnet "Gezeichnet" {
    bpmn "gezeichnet.bpmn"
    step T1 "Prüfen" { manual }
  }
  document scan "Ware scannen" {
    kind work_instruction
    file "anleitungen/scan.md"
    describes annehmen step "scannen"
  }
}
`,
  ],
  [
    "departments/lager/gezeichnet.bpmn",
    `<?xml version="1.0" encoding="UTF-8"?>
<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="d" targetNamespace="x">
  <bpmn:process id="P"><bpmn:task id="T1" name="Prüfen" /></bpmn:process>
</bpmn:definitions>`,
  ],
  ["departments/zoll/zoll.c4v", 'department zoll "Zoll" {\n}\n'],
]);
const DOCUMENT = "/r/main/e/documents/document%3Alager.scan";
const SYSTEM = "/r/main/e/element%3Aerp";
const PROCESS = "/r/main/process/annehmen";
const BUTTON = "Stimmt nicht oder fehlt?";

let result: CompileResult;
const rects = Range.prototype.getClientRects;
beforeAll(async () => {
  result = await compile(FILES, [documentFileOf(SCAN, "x\n")]);
  expect(result.diagnostics.filter(({ severity }) => severity === "error")).toEqual([]);
  // jsdom lays nothing out; the editor asks where the cursor is.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
});
afterAll(() => {
  Range.prototype.getClientRects = rects;
});

const report = (over: Partial<ReaderReport> = {}): ReaderReport => ({
  id: "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001",
  kind: "wrong",
  state: "open",
  text: "Der Knopf heißt <b>Buchen</b>.",
  ref: "main",
  element: "document:lager.scan",
  gone: null,
  name: "Ware scannen",
  stepName: null,
  read: { ref: "main", commit: OLD },
  day: "2027-03-03",
  department: "org:lager",
  answer: null,
  ...over,
});

/** The server with its reports; `asked` holds every request in order. */
function server(
  options: {
    reports?: ReaderReport[];
    accepts?: boolean;
    refuse?: () => Response;
    /** Refuses what is done with a report. */
    stuck?: boolean;
    textCommit?: string;
  } = {},
) {
  let reports = options.reports ?? [];
  const asked: { method: string; url: string; body: unknown }[] = [];
  const routes = async (request: ApiRequest): Promise<Response | undefined> => {
    const { method, url, body } = request;
    asked.push({ method, url, body });
    if (/\/reader-reports\/open$/.test(url)) {
      const open = new Map<
        string,
        { element: string; step?: string; count: number; latest: string }
      >();
      for (const { element, step, day, state } of reports) {
        if (state !== "open") continue;
        const key = `${element} ${step}`;
        const before = open.get(key);
        open.set(key, {
          element,
          ...(step === undefined ? {} : { step }),
          count: (before?.count ?? 0) + 1,
          latest: day,
        });
      }
      return json(200, {
        accepts: options.accepts ?? true,
        help: { text: "Hotline 4711", link: "https://intranet.example/it" },
        open: [...open.values()],
      });
    }
    if (method === "POST" && /\/reader-reports$/.test(url)) {
      return options.refuse?.() ?? new Response(null, { status: 204 });
    }
    if (method === "GET" && url.startsWith("/api/v1/reader-reports")) return json(200, { reports });
    const change = /^\/api\/v1\/reader-reports\/([^/]+)(?:\/(\w+))?$/.exec(url);
    if (change !== null) {
      if (options.stuck) return apiErrorResponse(500, "internal_error");
      const [, id, what] = change;
      reports = reports.flatMap((one) => {
        if (one.id !== id) return [one];
        if (what === "state") return [{ ...one, ...(body as Pick<ReaderReport, "state">) }];
        if (what === "department")
          return [{ ...one, ...(body as Pick<ReaderReport, "department">) }];
        if (what === "answer") return [{ ...one, answer: { ...(body as object), merged: true } }];
        return [];
      });
      return new Response(null, { status: 204 });
    }
    const text = /^\/api\/v1\/refs\/[^/]+\/documents\/([^/]+)$/.exec(url);
    if (text !== null) {
      return json(200, {
        document: decodeURIComponent(text[1] ?? ""),
        commit: options.textCommit ?? COMMIT,
        text: "# Scannen\n",
        pictures: [],
        approval: null,
        target: null,
        basis: [],
        standing: {
          changes: [],
          confirmation: null,
          comparable: true,
          noKeyUser: false,
          confirm: null,
        },
      });
    }
    if (url === "/api/v1/proposals/create-and-merge") {
      return json(201, {
        merged: true,
        proposal: proposal(41, { origin: "form", status: "merged" }),
        commit: "3".repeat(40),
      });
    }
    if (url.endsWith("/edits/preview")) {
      const { operations, extraChanges } = body as never as {
        operations: Parameters<typeof applyOperations>[1];
        extraChanges: { upsert: { path: string; content: string }[] };
      };
      const applied = await applyOperations(FILES, operations, {
        documents: [documentFileOf(SCAN, "x\n")],
        extraChanges: { upsert: extraChanges.upsert, delete: [] },
      });
      if (!applied.ok) throw new Error(JSON.stringify(applied));
      return json(200, {
        baseCommit: COMMIT,
        planHash: applied.planHash,
        files: [],
        changes: diff(result.model, applied.result.model, {}),
        renamedKeys: {},
        introduced: [],
        resolved: [],
        names: {},
        parents: {},
        steps: {},
        summaries: [...applied.summaries],
        canSubmit: true,
      });
    }
    if (url.endsWith("/edits"))
      return json(200, { ref: "main", commit: "3".repeat(40), parent: COMMIT });
    return undefined;
  };
  return { asked, routes };
}

const open = (
  url: string,
  { routes }: Pick<ReturnType<typeof server>, "routes">,
  who: Parameters<typeof session>[0] = {},
  preferences: { audience?: "keyuser" } = {},
) =>
  renderApp({
    url,
    preferences,
    session: session(who),
    refs: [
      ...REFS,
      refInfo("snapshot/alt", "snapshot"),
      refInfo("scenario/neu", "scenario"),
      refInfo("proposal/7", "proposal"),
    ],
    workspace: { result, files: FILES, commit: COMMIT, documents: new Map([[SCAN, "x\n"]]) },
    routes,
  });
const KEYUSER = { role: "keyuser" as const, departments: ["org:lager" as const] };
const EXPERT = { role: "expert" as const };

describe("reporting", () => {
  test("a viewer sees what is sent, sends it, and the page asks the server for nothing else", async () => {
    const s = server();
    const { user, queryClient } = await open(DOCUMENT, s);
    await user.click(await screen.findByRole("button", { name: BUTTON }));
    const dialog = within(screen.getByRole("dialog", { name: BUTTON }));
    await queriesSettled(queryClient);
    const before = s.asked.length;
    // Said before anything is sent.
    for (const text of [
      /keine Support-Anfrage. Sie bekommen keine Antwort/,
      "Ihr Name wird nicht gespeichert.",
      "Bitte keine Namen und keine Kundendaten.",
      /heutige Datum ohne Uhrzeit/,
      /Hotline 4711/,
    ]) {
      expect(dialog.getByText(text)).toBeTruthy();
    }
    expect(dialog.getByRole("link").getAttribute("href")).toBe("https://intranet.example/it");
    const send = dialog.getByRole<HTMLButtonElement>("button", { name: "Senden" });
    expect(send.disabled).toBe(true);
    await user.click(dialog.getByRole("radio", { name: "Etwas stimmt nicht" }));
    await pasteInto(user, dialog.getByRole("textbox"), "Maske XK01 ist weg.");
    await user.click(send);
    expect(await dialog.findByText("Danke, Ihr Hinweis ist da.")).toBeTruthy();
    await user.click(dialog.getByRole("button", { name: "Schließen" }));
    expect(screen.getByText(/^1 Hinweis offen, vom /)).toBeTruthy();
    await queriesSettled(queryClient);
    // A request beside it would stand in the server's log with the user id and the time (ADR-0052 §3).
    expect(s.asked.slice(before)).toEqual([
      {
        method: "POST",
        url: "/api/v1/refs/main/reader-reports",
        body: {
          kind: "wrong",
          text: "Maske XK01 ist weg.",
          element: "document:lager.scan",
          commit: COMMIT,
        },
      },
    ]);
    // Another one starts empty.
    await user.click(screen.getByRole("button", { name: BUTTON }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("");
  });

  test("the commit is the one of the text that was read, not of the model beside it", async () => {
    const s = server({ textCommit: "9".repeat(40) });
    const { user, queryClient } = await open(DOCUMENT, s);
    await queriesSettled(queryClient);
    await user.click(await screen.findByRole("button", { name: BUTTON }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("radio", { name: "Etwas fehlt" }));
    await pasteInto(user, dialog.getByRole("textbox"), "Text");
    await user.click(dialog.getByRole("button", { name: "Senden" }));
    await dialog.findByText("Danke, Ihr Hinweis ist da.");
    expect(s.asked.find(({ method }) => method === "POST")?.body).toMatchObject({
      commit: "9".repeat(40),
    });
  });

  test("a colleague's save while the dialog is open takes neither the text nor the place away", async () => {
    localStorage.setItem("c4v.processComments.rail", "open");
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const s = server();
    const { user, queryClient } = await open(`${PROCESS}?step=buchen`, s);
    await user.click(await screen.findByRole("button", { name: BUTTON }));
    await pasteInto(user, screen.getByRole("textbox"), "Wie storniere ich?");
    const lager = FILES.get("departments/lager/lager.c4v") as string;
    const next = await compile(
      new Map([
        ...FILES,
        [
          "departments/lager/lager.c4v",
          lager.replace('describes annehmen step "scannen"', 'describes annehmen step "buchen"'),
        ],
      ]),
      [documentFileOf(SCAN, "x\n")],
    );
    const { queryKey } = compiledQuery("main");
    await act(async () => {
      queryClient.setQueryData(queryKey, (now) =>
        now === undefined
          ? now
          : {
              ...now,
              commit: "3".repeat(40),
              model: next.model,
              stepSequences: next.stepSequences,
            },
      );
    });
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Wie storniere ich?");
    await user.click(dialog.getByRole("radio", { name: "Etwas fehlt" }));
    await user.click(dialog.getByRole("button", { name: "Senden" }));
    await dialog.findByText("Danke, Ihr Hinweis ist da.");
    expect(s.asked.find(({ method }) => method === "POST")?.body).toMatchObject({
      element: "process:annehmen",
      step: "buchen",
      commit: COMMIT,
    });
  });

  test("a module and an interface have the button, another element has none", async () => {
    for (const [key, there] of [
      ["element:erp.wm", true],
      ["interface:erp_zoll", true],
      ["org:lager", false],
    ] as const) {
      const view = await open(`/r/main/e/${encodeURIComponent(key)}`, server());
      await screen.findByRole("heading", { level: 1 });
      await queriesSettled(view.queryClient);
      expect(screen.queryByRole("button", { name: BUTTON }) !== null, key).toBe(there);
      view.unmount();
    }
  });

  test("a refusal keeps the text and says what to do", async () => {
    let code = "ref_changed";
    const s = server({ refuse: () => apiErrorResponse(409, code as "ref_changed") });
    const { user } = await open(SYSTEM, s);
    await user.click(await screen.findByRole("button", { name: BUTTON }));
    const dialog = within(screen.getByRole("dialog"));
    await user.click(dialog.getByRole("radio", { name: "Etwas fehlt" }));
    await pasteInto(user, dialog.getByRole("textbox"), "Text");
    await user.click(dialog.getByRole("button", { name: "Senden" }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(/Laden Sie die Seite neu/);
    code = "conflict";
    await user.click(dialog.getByRole("button", { name: "Senden" }));
    await waitFor(() =>
      expect(dialog.getByRole("alert").textContent).toMatch(/schon so viele Hinweise/),
    );
    code = "rate_limited";
    await user.click(dialog.getByRole("button", { name: "Senden" }));
    await waitFor(() =>
      expect(dialog.getByRole("alert").textContent).toMatch(/in der letzten Stunde sehr viele/),
    );
    // Closed and opened again: what was typed is still there.
    await user.click(dialog.getByRole("button", { name: "Abbrechen" }));
    await user.click(screen.getByRole("button", { name: BUTTON }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox").value).toBe("Text");
  });

  test("beside the diagram: the step's one text first, or the step; without a text the step", async () => {
    localStorage.setItem("c4v.processComments.rail", "open");
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const s = server();
    const { user } = await open(`${PROCESS}?step=scannen`, s);
    await user.click(await screen.findByRole("button", { name: BUTTON }));
    const about = screen.getByRole<HTMLSelectElement>("combobox", { name: "Es geht um" });
    expect([...about.options].map(({ text }) => text)).toEqual([
      "Ware scannen",
      "Schritt „Scannen“",
    ]);
    await user.click(screen.getByRole("button", { name: "Abbrechen" }));

    await user.click(screen.getByRole("button", { name: /Buchen/ }));
    await user.click(screen.getByRole("button", { name: BUTTON }));
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getByText("Schritt „Buchen“")).toBeTruthy();
    await user.click(dialog.getByRole("radio", { name: "Etwas fehlt" }));
    await pasteInto(user, dialog.getByRole("textbox"), "Wie storniere ich?");
    await user.click(dialog.getByRole("button", { name: "Senden" }));
    await dialog.findByText("Danke, Ihr Hinweis ist da.");
    expect(s.asked.find(({ method }) => method === "POST")?.body).toMatchObject({
      kind: "missing",
      element: "process:annehmen",
      step: "buchen",
    });
  });

  test("on scenarios and proposals, never on a snapshot or in a public demo", async () => {
    for (const ref of ["scenario/neu", "proposal/7"]) {
      const view = await open(DOCUMENT.replace("main", encodeURIComponent(ref)), server());
      expect(await screen.findByRole("button", { name: BUTTON })).toBeTruthy();
      view.unmount();
    }
    const s = server({ reports: [report()] });
    const old = await open(DOCUMENT.replace("main", "snapshot%2Falt"), s, EXPERT);
    await screen.findByRole("heading", { level: 1, name: /Ware scannen/ });
    await queriesSettled(old.queryClient);
    expect(screen.queryByRole("button", { name: BUTTON })).toBeNull();
    expect(s.asked.some(({ url }) => url.includes("reader-reports"))).toBe(false);
    old.unmount();
    const demo = server({ reports: [report()] });
    const { queryClient } = await open(DOCUMENT, demo, { visitor: true, publicDemo: true });
    await screen.findByRole("heading", { level: 1, name: /Ware scannen/ });
    await queriesSettled(queryClient);
    expect(screen.queryByRole("button", { name: BUTTON })).toBeNull();
    expect(demo.asked.some(({ url }) => url.includes("reader-reports"))).toBe(false);
  });
});

describe("what is open", () => {
  test("a viewer sees the number and the day, not the text, and asks for no texts", async () => {
    const s = server({ reports: [report(), report({ id: report().id.replace("0001", "0002") })] });
    await open(DOCUMENT, s);
    const line = await screen.findByText(/^2 Hinweise offen, zuletzt am /);
    // A sheet on the wall would warn for years.
    expect(line.className).toContain("print:hidden");
    expect(document.querySelector("[data-reader-reports]")).toBeNull();
    expect(s.asked.some(({ url }) => url.startsWith("/api/v1/reader-reports"))).toBe(false);
  });

  test("those who answer see the cards, settle, pass on and delete them", async () => {
    const other = report({ id: report().id.replace("0001", "0002"), text: "Zweiter" });
    const s = server({ reports: [report(), other] });
    const { user } = await open(DOCUMENT, s, KEYUSER);
    const panel = within(await screen.findByRole("region", { name: "Hinweise (2)" }));
    // Plain text, never HTML.
    expect(panel.getByText("Der Knopf heißt <b>Buchen</b>.")).toBeTruthy();
    const [first] = panel.getAllByRole("listitem");
    const card = within(first as HTMLElement);
    // The commit is a technical id: Expert mode only.
    expect(card.getByText(/gelesen in main$/)).toBeTruthy();
    expect(card.getByRole("link", { name: "Dokument korrigieren" }).getAttribute("href")).toBe(
      `${DOCUMENT}/edit?report=${report().id}`,
    );
    await user.click(card.getByRole("button", { name: "Erledigt" }));
    await waitFor(() => expect(panel.getAllByRole("listitem")).toHaveLength(1));
    // The button went with its card: the list has the focus, not the top of the page.
    expect(document.activeElement?.getAttribute("role")).toBe("group");
    expect(await screen.findByText(/^1 Hinweis offen/)).toBeTruthy();
    await user.click(panel.getByRole("button", { name: "1 geschlossenen anzeigen" }));
    expect(panel.getByRole("button", { name: "Wieder öffnen" })).toBeTruthy();

    await user.click(panel.getAllByRole("button", { name: /Weitere Aktionen/ })[0] as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: "Weitergeben …" }));
    const pass = within(await screen.findByRole("dialog", { name: "Hinweis weitergeben" }));
    const to = pass.getByRole<HTMLSelectElement>("combobox", { name: "An" });
    expect([...to.options].map(({ text }) => text)).toEqual(["Experten", "Zoll"]);
    await user.selectOptions(to, "Zoll");
    await user.click(pass.getByRole("button", { name: "Weitergeben" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(s.asked.findLast(({ method }) => method === "PUT")).toMatchObject({
      url: `/api/v1/reader-reports/${other.id}/department`,
      body: { department: "org:zoll" },
    });
  });

  test("the last report goes: the focus is on the page's content, and only when a card had it", async () => {
    const s = server({ reports: [report()] });
    const { user } = await open(DOCUMENT, s, KEYUSER);
    await user.click(await screen.findByRole("button", { name: /Weitere Aktionen/ }));
    await user.click(await screen.findByRole("menuitem", { name: "Endgültig löschen …" }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: "Endgültig löschen" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: /^Hinweise/ })).toBeNull());
    await waitFor(() => expect(document.activeElement?.id).toBe("content"));
  });

  test("the way from „Zu erledigen“ opens the rail at the reports, in a browser that never opened it (#573)", async () => {
    expect(localStorage.getItem("c4v.processComments.rail")).toBeNull();
    const at = report({ element: "process:annehmen", step: "scannen" });
    const s = server({ reports: [at] });
    await open(`${PROCESS}?rail=instructions&step=scannen`, s, KEYUSER);
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-reader-report]");
      if (found === null) throw new Error("no report");
      return found;
    });
    expect(card.closest("[hidden]")).toBeNull();
    expect(document.activeElement?.textContent).toBe("Hinweise (1)");
    // What this browser remembers stays as it was.
    expect(localStorage.getItem("c4v.processRail.tab")).toBeNull();
  });

  test("another step has fewer reports: the list does not take the focus", async () => {
    localStorage.setItem("c4v.processComments.rail", "open");
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const at = (step: string, id: string) =>
      report({ id: report().id.replace("0001", id), element: "process:annehmen", step });
    const s = server({
      reports: [at("scannen", "0001"), at("scannen", "0002"), at("buchen", "0003")],
    });
    const { user, router } = await open(`${PROCESS}?step=scannen`, s, KEYUSER);
    await waitFor(() => expect(document.querySelectorAll("[data-reader-report]")).toHaveLength(2));
    await user.click(document.body);
    await act(() =>
      router.navigate({
        to: "/r/$ref/process/$id",
        params: { ref: "main", id: "annehmen" },
        search: { step: "buchen" },
      }),
    );
    await waitFor(() => expect(document.querySelectorAll("[data-reader-report]")).toHaveLength(1));
    expect(document.activeElement).toBe(document.body);
  });

  test("passed on twice, it goes where the dialog says each time", async () => {
    const s = server({ reports: [report()] });
    const { user } = await open(DOCUMENT, s, EXPERT);
    const pass = async (choose?: string) => {
      await user.click(await screen.findByRole("button", { name: /Weitere Aktionen/ }));
      await user.click(await screen.findByRole("menuitem", { name: "Weitergeben …" }));
      const dialog = within(await screen.findByRole("dialog"));
      const to = dialog.getByRole<HTMLSelectElement>("combobox");
      if (choose !== undefined) await user.selectOptions(to, choose);
      const shown = to.selectedOptions[0]?.text;
      await user.click(dialog.getByRole("button", { name: "Weitergeben" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      return shown;
    };
    expect(await pass("Zoll")).toBe("Zoll");
    await screen.findByText("an Zoll");
    expect(await pass()).toBe("Experten");
    expect(s.asked.filter(({ method }) => method === "PUT").map(({ body }) => body)).toEqual([
      { department: "org:zoll" },
      { department: null },
    ]);
  });

  test("a report on a step leads to a new document there and to the drawing at that step", async () => {
    localStorage.setItem("c4v.processComments.rail", "open");
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const s = server({
      reports: [report({ element: "process:gezeichnet", step: "T1", stepName: "Prüfen" })],
    });
    await open("/r/main/process/gezeichnet", s, KEYUSER);
    const card = within(await screen.findByRole("listitem"));
    const { id } = report();
    expect(card.getByRole("link", { name: "Dokument schreiben" }).getAttribute("href")).toBe(
      `/r/main/instructions/new?report=${id}&process=process%3Agezeichnet&step=T1`,
    );
    expect(card.getByRole("link", { name: "Prozess bearbeiten" }).getAttribute("href")).toBe(
      "/r/main/process/gezeichnet/edit?task=T1",
    );
  });

  test("once the proposal made from it is in, card and proposal offer to close it, and a failure shows", async () => {
    const merged = report({ answer: { proposal: 7, merged: true } });
    const s = server({ reports: [merged] });
    const page = await open(DOCUMENT, s, KEYUSER);
    expect(await screen.findByText(/ist übernommen. Ist er damit erledigt/)).toBeTruthy();
    expect(screen.queryByRole("link", { name: "Dokument korrigieren" })).toBeNull();
    page.unmount();

    const user = userEvent.setup();
    const answered = (stuck: boolean) => {
      const { routes, asked } = server({
        reports: [merged, report({ id: report().id.replace("0001", "0003") })],
        stuck,
      });
      return { routes, asked };
    };
    for (const stuck of [true, false]) {
      const { routes, asked } = answered(stuck);
      const view = await renderApp({
        url: "/r/main/review/proposals/7",
        session: session(KEYUSER),
        routes: (request) =>
          request.url === "/api/v1/proposals/7"
            ? json(200, { ...proposal(7, { status: "merged" }), description: "", events: [] })
            : routes(request),
      });
      // Only the one made from this proposal.
      await user.click(await screen.findByRole("button", { name: "Hinweis ist erledigt" }));
      if (stuck)
        expect(await screen.findByText(/^Das hat nicht geklappt\. Vielleicht/)).toBeTruthy();
      else {
        await waitFor(() =>
          expect(screen.queryByRole("button", { name: "Hinweis ist erledigt" })).toBeNull(),
        );
      }
      expect(asked.filter(({ method }) => method === "PUT")).toMatchObject([
        { url: `/api/v1/reader-reports/${merged.id}/state`, body: { state: "done" } },
      ]);
      view.unmount();
    }
  });

  test("a report whose document is gone stands on „Anleitungen“, and one of a gone step at its process", async () => {
    localStorage.setItem("c4v.processComments.rail", "open");
    localStorage.setItem("c4v.processRail.tab", "instructions");
    const s = server({
      reports: [
        report({
          gone: "element",
          element: "process:alt",
          name: "Altes Blatt",
          step: "x",
          stepName: "Falten",
        }),
        report({
          id: report().id.replace("0001", "0002"),
          gone: "step",
          element: "process:annehmen",
          step: "alt",
          stepName: "Alt",
        }),
      ],
    });
    const list = await open("/r/main/instructions", s, KEYUSER);
    const lost = within(await screen.findByRole("region", { name: "1 Hinweis ohne Stelle" }));
    expect(lost.getByText("Altes Blatt · Schritt „Falten“")).toBeTruthy();
    expect(lost.getByText("In main gibt es das nicht mehr, worum es hier geht.")).toBeTruthy();
    expect(lost.queryByRole("link")).toBeNull();
    list.unmount();
    await open(PROCESS, s, KEYUSER);
    expect(await screen.findByText("Diesen Schritt gibt es in main nicht mehr.")).toBeTruthy();
  });
});

test("an Expert writes a document about a system from a report, and the app offers to close it", async () => {
  const about = report({
    element: "element:erp",
    name: "ERP",
    text: "Meldung M7 021: was tun?",
    kind: "missing",
    department: null,
  });
  const s = server({ reports: [about] });
  const { user, router } = await open(SYSTEM, s, EXPERT);
  const panel = within(await screen.findByRole("region", { name: "Hinweise (1)" }));
  expect(panel.getByText("an die Experten")).toBeTruthy();
  expect(panel.getByText(/gelesen in main \(1111111\)$/)).toBeTruthy();
  await user.click(panel.getByRole("link", { name: "Dokument schreiben" }));

  // The report stays in view, and „Bekannter Fehler“ is the beginning that fits.
  expect(await screen.findByText("Meldung M7 021: was tun?")).toBeTruthy();
  const template = screen.getByRole("button", { name: "Bekannter Fehler" });
  expect(template.className).not.toBe(
    screen.getByRole("button", { name: "Arbeitsanweisung" }).className,
  );
  await user.click(template);
  await pasteInto(user, screen.getByRole("textbox", { name: "Name" }), "Meldung M7 021");
  const [save] = screen.getAllByRole<HTMLButtonElement>("button", { name: "Speichern …" });
  await waitFor(() => expect(save?.disabled).toBe(false));
  await user.click(save as HTMLElement);
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  await previewSettled();
  await user.click(dialog.getByRole("button", { name: "Speichern" }));
  await dialog.findByText("Gespeichert");
  await waitFor(() =>
    expect(s.asked.findLast(({ url }) => url.endsWith("/answer"))?.body).toEqual({
      commit: "3".repeat(40),
    }),
  );
  await user.click(dialog.getByRole("button", { name: "Schließen" }));

  // It asks, and only the person closes it.
  const closing = within(
    await screen.findByRole("dialog", { name: "Ist der Hinweis damit erledigt?" }),
  );
  expect(s.asked.some(({ url }) => url.endsWith("/state"))).toBe(false);
  await user.click(closing.getByRole("button", { name: "Hinweis ist erledigt" }));
  await waitFor(() => expect(router.state.location.pathname).toMatch(/\/e\/documents\//));
  expect(s.asked.find(({ url }) => url.endsWith("/state"))).toMatchObject({
    url: `/api/v1/reader-reports/${about.id}/state`,
    body: { state: "done" },
  });
});

test("a Key-User corrects and approves in one step: the app offers to close the report as well", async () => {
  const s = server({ reports: [report()] });
  const { user, router } = await open(DOCUMENT, s, KEYUSER);
  await user.click(await screen.findByRole("link", { name: "Dokument korrigieren" }));
  await user.click(await screen.findByRole("button", { name: "Markdown" }));
  const field = await screen.findByRole("textbox", { name: "Markdown" });
  await pasteInto(user, field, "Neu\n");
  const [save] = screen.getAllByRole<HTMLButtonElement>("button", { name: "Speichern …" });
  await waitFor(() => expect(save?.disabled).toBe(false));
  await user.click(save as HTMLElement);
  const dialog = within(await screen.findByRole("dialog", { name: "Dokument speichern" }));
  await user.click(await dialog.findByRole("button", { name: "Speichern und freigeben" }));
  await dialog.findByText("Freigegeben");
  await waitFor(() =>
    expect(s.asked.findLast(({ url }) => url.endsWith("/answer"))?.body).toEqual({ proposal: 41 }),
  );
  await user.click(dialog.getByRole("button", { name: "Schließen" }));
  const closing = within(
    await screen.findByRole("dialog", { name: "Ist der Hinweis damit erledigt?" }),
  );
  await user.click(closing.getByRole("button", { name: "Offen lassen" }));
  await waitFor(() => expect(router.state.location.pathname).toBe(DOCUMENT));
  expect(s.asked.some(({ url }) => url.endsWith("/state"))).toBe(false);
});

test("Management mode reads the reports and offers nothing to do with them, on the card and on the proposal", async () => {
  const admin = { role: "admin" as const };
  const s = server({ reports: [report({ answer: { proposal: 7, merged: true } })] });
  const card = await open(DOCUMENT, s, admin);
  const panel = within(await screen.findByRole("region", { name: "Hinweise (1)" }));
  expect(panel.getByText(report().text)).toBeTruthy();
  const item = within(panel.getByRole("listitem"));
  expect(item.queryAllByRole("button")).toEqual([]);
  card.unmount();
  await renderApp({
    url: "/r/main/review/proposals/7",
    session: session(admin),
    routes: (request) =>
      request.url === "/api/v1/proposals/7"
        ? json(200, { ...proposal(7, { status: "merged" }), description: "", events: [] })
        : s.routes(request),
  });
  expect(await screen.findByText(report().text)).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Hinweis ist erledigt" })).toBeNull();
});

describe("the way from a report to the correction", () => {
  const LINKS = [
    "Dokument korrigieren",
    "Dokument schreiben",
    "Prozess bearbeiten",
    "Im Editor öffnen",
  ];
  const step = report({ element: "process:annehmen", step: "scannen", name: "Ware annehmen" });
  const system = report({ element: "element:erp", department: null, name: "ERP" });
  const expertAsKeyUser = "keyuser" as const;
  test.each<
    [string, Parameters<typeof session>[0], "keyuser" | undefined, ReaderReport, string, string[]]
  >([
    [
      "a KeyUser and a text of their department",
      KEYUSER,
      undefined,
      report(),
      DOCUMENT,
      ["Dokument korrigieren"],
    ],
    [
      "a KeyUser of another department",
      { ...KEYUSER, departments: ["org:zoll"] },
      undefined,
      report(),
      DOCUMENT,
      [],
    ],
    ["a KeyUser and a system", KEYUSER, undefined, system, SYSTEM, []],
    [
      "an Expert and a system",
      EXPERT,
      undefined,
      system,
      SYSTEM,
      ["Dokument schreiben", "Im Editor öffnen"],
    ],
    [
      "an Expert in Key-User mode and a system",
      EXPERT,
      expertAsKeyUser,
      system,
      SYSTEM,
      ["Dokument schreiben"],
    ],
    [
      "an Expert and a step that is not drawn",
      EXPERT,
      undefined,
      step,
      `${PROCESS}?step=scannen`,
      ["Dokument schreiben"],
    ],
  ])("%s", async (_name, who, audience, one, url, expected) => {
    localStorage.setItem("c4v.processComments.rail", "open");
    localStorage.setItem("c4v.processRail.tab", "instructions");
    await open(url, server({ reports: [one] }), who, audience && { audience });
    const card = await waitFor(() => {
      const found = document.querySelector<HTMLElement>("[data-reader-report]");
      if (found === null) throw new Error("no card");
      return found;
    });
    const links = within(card)
      .queryAllByRole("link")
      .map(({ textContent }) => textContent ?? "");
    expect(links.filter((text) => LINKS.includes(text))).toEqual(expected);
  });
});

test("what is done with a report and fails says so, and the report stays", async () => {
  const s = server({
    reports: [report(), report({ id: report().id.replace("0001", "0002"), state: "done" })],
    stuck: true,
  });
  const { user } = await open(DOCUMENT, s, KEYUSER);
  const panel = within(await screen.findByRole("region", { name: /^Hinweise/ }));
  const failed = /^Das hat nicht geklappt. Vielleicht hat jemand anderes/;
  await user.click(panel.getByRole("button", { name: "Erledigt" }));
  expect((await panel.findByRole("alert")).textContent).toMatch(failed);
  await user.click(panel.getByRole("button", { name: "1 geschlossenen anzeigen" }));
  await user.click(panel.getByRole("button", { name: "Wieder öffnen" }));
  await waitFor(() => expect(panel.getAllByRole("alert")).toHaveLength(2));
  for (const [entry, confirm] of [
    ["Weitergeben …", "Weitergeben"],
    ["Endgültig löschen …", "Endgültig löschen"],
  ] as const) {
    await user.click(panel.getAllByRole("button", { name: /Weitere Aktionen/ })[0] as HTMLElement);
    await user.click(await screen.findByRole("menuitem", { name: entry }));
    const dialog = within(await screen.findByRole("dialog"));
    await user.click(dialog.getByRole("button", { name: confirm }));
    expect((await dialog.findByRole("alert")).textContent).toMatch(failed);
    await user.click(dialog.getByRole("button", { name: "Abbrechen" }));
  }
  expect(panel.getAllByRole("listitem")).toHaveLength(2);
});

test("a closed report is opened again", async () => {
  const s = server({ reports: [report({ state: "dismissed" })] });
  const { user } = await open(DOCUMENT, s, KEYUSER);
  await user.click(await screen.findByRole("button", { name: "1 geschlossenen anzeigen" }));
  await user.click(screen.getByRole("button", { name: "Wieder öffnen" }));
  expect(await screen.findByRole("region", { name: "Hinweise (1)" })).toBeTruthy();
  expect(await screen.findByRole("button", { name: "Erledigt" })).toBeTruthy();
  expect(s.asked.findLast(({ method }) => method === "PUT")?.body).toEqual({ state: "open" });
});

describe("the help of the dialog in Administration", () => {
  test("a role that was dropped meanwhile: the save is refused and the note shows", async () => {
    const s = server();
    const routes = async (request: ApiRequest) =>
      request.url !== "/api/v1/admin/reader-report-help"
        ? s.routes(request)
        : request.method === "PUT"
          ? apiErrorResponse(403, "forbidden")
          : json(200, { text: null, link: null });
    const { user } = await open("/admin/reader-reports", { routes }, { role: "admin" });
    await pasteInto(user, await screen.findByRole("textbox", { name: "Text" }), "Hotline 4711");
    await user.click(screen.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Nur für Administratoren.")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Text" })).toBeNull();
  });

  test("an admin enters a text and a link; another scheme is refused before it is sent", async () => {
    const s = server();
    const saved: unknown[] = [];
    const routes = async (request: ApiRequest) => {
      if (request.url !== "/api/v1/admin/reader-report-help") return s.routes(request);
      if (request.method === "PUT") saved.push(request.body);
      if (request.method !== "PUT") return json(200, { text: null, link: null });
      const { seen: _, ...said } = request.body as SetReaderReportHelpRequest;
      return json(200, said);
    };
    const { user } = await open("/admin/reader-reports", { routes }, { role: "admin" });
    await pasteInto(user, await screen.findByRole("textbox", { name: "Text" }), "Hotline 4711");
    const link = screen.getByRole("textbox", { name: "Link" });
    const save = screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" });
    await pasteInto(user, link, "javascript:alert(1)");
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/mit https:\/\/, http:\/\/ oder mailto: beginnt/)).toBeTruthy();
    await user.clear(link);
    await pasteInto(user, link, "mailto:hilfe@example.com");
    await user.click(save);
    expect(await screen.findByText("Gespeichert.")).toBeTruthy();
    expect(saved).toEqual([
      {
        ...{ text: "Hotline 4711", link: "mailto:hilfe@example.com" },
        seen: { text: null, link: null },
      },
    ]);
  });

  /** The page of A, and `other`: what B saves meanwhile. */
  async function twoAdmins() {
    const s = server();
    let now: ReaderReportHelp = { text: "Hotline 4711", link: null };
    let loses = false;
    let fails = false;
    /** How many times the page asks in vain. */
    let isCut = 0;
    const routes = async (request: ApiRequest) => {
      if (request.url !== "/api/v1/admin/reader-report-help") return s.routes(request);
      if (request.method === "PUT") {
        if (fails) return apiErrorResponse(500, "internal_error");
        const { seen, ...said } = request.body as SetReaderReportHelpRequest;
        const { stored, clashes } = mergeSeen(now, seen, said, [["text", "link"]]);
        if (clashes.length > 0) return apiErrorResponse(409, "changed_meanwhile");
        now = stored;
        if (loses) {
          loses = false;
          throw new TypeError("Failed to fetch");
        }
      } else if (isCut > 0) {
        isCut -= 1;
        return apiErrorResponse(503, "internal_error");
      }
      return json(200, now);
    };
    const rendered = await open("/admin/reader-reports", { routes }, { role: "admin" });
    const text = await screen.findByRole<HTMLInputElement>("textbox", { name: "Text" });
    return {
      ...{ ...rendered, text },
      other: async (next: ReaderReportHelp, isLoaded = true) => {
        now = next;
        if (isLoaded)
          await rendered.queryClient.refetchQueries({ queryKey: ["admin", "reader-report-help"] });
      },
      save: screen.getByRole<HTMLButtonElement>("button", { name: "Speichern" }),
      stored: () => now,
      failNext: () => {
        fails = true;
      },
      loseNext: (cannotAsk = false) => {
        loses = true;
        isCut = cannotAsk ? 2 : 0;
      },
    };
  }

  test("a form nobody touched follows what another admin saves, and has nothing to save (#1047)", async () => {
    const { text, other, save } = await twoAdmins();
    await other({ text: "Hotline 4712", link: null });
    await waitFor(() => expect(text.value).toBe("Hotline 4712"));
    expect(save.disabled).toBe(true);
  });

  test("the first save came in and its answer got lost: the old text typed again is saved, since the last word counts (#1047)", async () => {
    const { user, text, save, stored, loseNext } = await twoAdmins();
    loseNext();
    await user.type(text, " falsch");
    await user.click(save);
    // The page has asked, and says that it came in.
    await screen.findByText("Gespeichert.");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(stored().text).toBe("Hotline 4711 falsch");
    await user.clear(text);
    await pasteInto(user, text, "Hotline 4711");
    await waitFor(() => expect(save.disabled).toBe(false));
    await user.click(save);
    await screen.findByText("Gespeichert.");
    expect(stored().text).toBe("Hotline 4711");
  });

  test("a lost answer, and the page cannot ask: the next words are saved, and nobody else is named (#1047)", async () => {
    const { user, text, save, stored, loseNext } = await twoAdmins();
    loseNext(true);
    await user.type(text, " neu");
    await user.click(save);
    await screen.findByText(/^Ob das angekommen ist/);
    await user.type(text, "er");
    await user.click(save);
    await screen.findByText("Gespeichert.");
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
    expect(stored().text).toBe("Hotline 4711 neuer");
  });

  test("a lost answer, and the page cannot ask: the old text typed again can be saved, and is (#1047)", async () => {
    const { user, text, save, stored, loseNext } = await twoAdmins();
    loseNext(true);
    await user.type(text, " falsch");
    await user.click(save);
    await screen.findByText(/^Ob das angekommen ist/);
    await user.clear(text);
    await pasteInto(user, text, "Hotline 4711");
    expect(save.disabled).toBe(false);
    await user.click(save);
    await screen.findByText("Gespeichert.");
    expect(stored().text).toBe("Hotline 4711");
  });

  test("saved with Enter and refused: the note takes the keyboard, and the next Enter replaces nothing (#1047)", async () => {
    const { user, text, other, stored } = await twoAdmins();
    await user.type(text, "!");
    await other({ text: "Von B", link: null }, false);
    await user.keyboard("{Enter}");
    const note = await screen.findByText(/Inzwischen geändert/);
    await waitFor(() => expect(document.activeElement?.contains(note)).toBe(true));
    // Also when the moment is over: the cursor is not in the form any more.
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await user.keyboard("{Enter}");
    expect(stored().text).toBe("Von B");
  });

  test("a save that fails after an earlier one was found to have come in says so (#1047)", async () => {
    const { user, text, save, loseNext, failNext, queryClient } = await twoAdmins();
    loseNext(true);
    await user.type(text, " neu");
    await user.click(save);
    await screen.findByText(/^Ob das angekommen ist/);
    await user.type(text, "er");
    await queryClient.refetchQueries({ queryKey: ["admin", "reader-report-help"] });
    await queriesSettled(queryClient);
    failNext();
    await user.click(save);
    expect((await screen.findByRole("alert")).textContent).not.toBe("");
    expect(screen.queryByText("Gespeichert.")).toBeNull();
  });

  test("an older answer that arrives after the save does not bring back what was stored before (#1047)", async () => {
    const { user, text, save, stored, queryClient, fetchMock } = await twoAdmins();
    const url = "/api/v1/admin/reader-report-help";
    // Asked before the save, answered after it.
    const old = json(200, stored());
    const answer = fetchMock.getMockImplementation() as typeof fetch;
    let arrive = () => {};
    const arrived = new Promise<void>((resolve) => {
      arrive = resolve;
    });
    let asked = false;
    fetchMock.mockImplementation(async (input, init) => {
      if (String(input) !== url || (init?.method ?? "GET") !== "GET" || asked)
        return answer(input, init);
      asked = true;
      await arrived;
      return old;
    });
    void queryClient.refetchQueries({ queryKey: ["admin", "reader-report-help"] });
    await waitFor(() => expect(asked).toBe(true));
    await user.type(text, " neu");
    await user.click(save);
    await screen.findByText("Gespeichert.");
    arrive();
    await queriesSettled(queryClient);
    expect(text.value).toBe("Hotline 4711 neu");
  });

  test("typing on after the note keeps the focus, also over what is stored (#1047)", async () => {
    const { user, text, other, save } = await twoAdmins();
    await user.type(text, "!");
    await other({ text: null, link: null }, false);
    await user.click(save);
    await screen.findByText(/Inzwischen geändert/);
    await user.clear(text);
    expect(screen.queryByText(/Inzwischen geändert/)).toBeNull();
    await user.type(text, "Hotline 99");
    expect(text.value).toBe("Hotline 99");
    expect(document.activeElement).toBe(text);
  });

  test("after a save the form is as untouched as before: it follows, and the next words are no change of somebody else", async () => {
    const { user, text, other, save, stored } = await twoAdmins();
    await user.type(text, "!");
    await user.click(save);
    await screen.findByText("Gespeichert.");
    await other({ text: "Von B", link: null });
    await waitFor(() => expect(text.value).toBe("Von B"));
    expect(save.disabled).toBe(true);
    await user.type(text, " und A");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(text.value).toBe("Von B und A");
    await user.click(save);
    await waitFor(() => expect(stored().text).toBe("Von B und A"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test.each([true, false])(
    "both changed it: the box says from what to what, and saving again replaces it (loaded again meanwhile: %s)",
    async (isLoaded) => {
      const { user, text, other, save, stored } = await twoAdmins();
      await user.clear(text);
      await pasteInto(user, text, "Frau Muster fragen");
      await other({ text: "Hotline 4711", link: "https://hr.example/" }, isLoaded);
      await user.click(save);
      const note = await screen.findByRole("alert");
      expect(note.textContent).toContain(
        "Inzwischen geändert: Link, vorher keine Angabe, jetzt https://hr.example/.",
      );
      expect(stored().link).toBe("https://hr.example/");
      expect(text.value).toBe("Frau Muster fragen");
      // The second half of a double click replaces nothing, nor does Enter.
      expect(save.disabled).toBe(true);
      await user.type(text, "{Enter}");
      expect(stored().link).toBe("https://hr.example/");
      await waitFor(() => expect(save.disabled).toBe(false), { timeout: 3000 });
      await user.click(save);
      await screen.findByText("Gespeichert.");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(stored()).toEqual({ text: "Frau Muster fragen", link: null });
    },
  );
});
