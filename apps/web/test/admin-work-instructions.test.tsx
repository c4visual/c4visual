// Administration · Arbeitsanweisungen (ADR-0050): the company's choice and one per department over `main`'s
// model, the number of warnings with the way to them, one save for all changes, and what the page says when it
// cannot save or read. The server here writes `c4visual.json` as the real one does and compiles it again.

import type { SetInstructionWarningsRequest } from "@c4visual/api-contract";
import { type CompileResult, compile, setInstructionWarnings } from "@c4visual/engine";
import { act, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, test } from "vitest";
import {
  type ApiRequest,
  apiCalls,
  apiErrorResponse,
  currentPath,
  json,
  type MockWorkspace,
  type RenderAppOptions,
  renderApp,
  session,
} from "./helpers";
import { holds, queriesSettled } from "./settle";

const PAGE = "/admin/work-instructions";
const ROUTE = "/api/v1/admin/instruction-warnings";
const SETTINGS = "c4visual.json";
const PARENT = "1".repeat(40);

/** Vertrieb writes instructions and misses one, Lager has none for two processes, Einkauf has nothing to do. */
const FILES: ReadonlyMap<string, string> = new Map([
  [SETTINGS, '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    'company muster "Muster GmbH" {}\nvalueStream auftrag "Auftrag" {\n  stage kern "Kern"\n}\n',
  ],
  ["departments/einkauf/einkauf.c4v", 'department einkauf "Einkauf" {}\n'],
  [
    "departments/lager/lager.c4v",
    `department lager "Lager" {
  process packen "Packen" { stage auftrag.kern }
  process laden "Laden" { stage auftrag.kern }
}
`,
  ],
  [
    "departments/vertrieb/vertrieb.c4v",
    `department vertrieb "Vertrieb" {
  process angebot "Angebot" { stage auftrag.kern }
  process reklamation "Reklamation" { stage auftrag.kern }
  document angebot "Angebot schreiben" {
    kind work_instruction
    url "https://dms.example/a/1"
    describes angebot
  }
}
`,
  ],
]);

type Refuse = (body: SetInstructionWarningsRequest) => Response | undefined;

/** `main` with the route: a save compiles the changed file, `refuse` answers instead of it. */
async function serverOf(settings: string, options: { refuse?: Refuse } = {}) {
  let commits = 1;
  const saves: SetInstructionWarningsRequest[] = [];
  const state = async (text: string): Promise<MockWorkspace> => {
    const files = new Map(FILES).set(SETTINGS, text);
    const result: CompileResult = await compile(files);
    return { result, files, commit: String(commits).repeat(40) };
  };
  let main = await state(settings);
  const push = async (text: string) => {
    commits += 1;
    main = await state(text);
  };
  return {
    saves,
    push,
    text: () => main.files.get(SETTINGS) ?? "",
    /** The next saves are answered with this. */
    refuse: (next: Refuse | undefined) => {
      options.refuse = next;
    },
    main: () => main,
    routes: async ({ method, url, body }: ApiRequest): Promise<Response | undefined> => {
      if (method === "GET" && url === "/api/v1/refs/main/model") {
        const { result, commit } = main;
        const { model, stepSequences, bpmnCoverage } = result;
        return json(200, { commit, model, stepSequences, bpmnCoverage });
      }
      if (method === "GET" && /^\/api\/v1\/refs\/[^/]+\/diagnostics/.test(url))
        return json(200, { commit: main.commit, diagnostics: main.result.diagnostics });
      if (method !== "PUT" || url !== ROUTE) return undefined;
      const request = body as SetInstructionWarningsRequest;
      saves.push(request);
      const refused = options.refuse?.(request);
      if (refused !== undefined) return refused;
      const parent = main.commit;
      const next = setInstructionWarnings(main.files.get(SETTINGS) ?? "", {
        ...(request.company === undefined ? {} : { company: request.company }),
        departments: new Map(
          (request.departments ?? []).map(({ department, choice }) => [
            department.slice("org:".length),
            choice,
          ]),
        ),
      });
      if (next === undefined) return apiErrorResponse(409, "conflict");
      await push(next);
      return json(200, { commit: main.commit, parent });
    },
  };
}

type Server = Awaited<ReturnType<typeof serverOf>>;

async function open(server: Server, options: RenderAppOptions = {}) {
  const app = await renderApp({
    url: PAGE,
    session: session({ role: "admin" }),
    routes: server.routes,
    ...options,
  });
  await queriesSettled(app.queryClient);
  return app;
}

const company = () => screen.getByRole("group", { name: "Ganzes Unternehmen" });
const pressed = () =>
  within(company())
    .getAllByRole("button")
    .filter((button) => button.getAttribute("aria-pressed") === "true")
    .map(({ textContent }) => textContent);
const select = (department: string) =>
  screen.getByRole<HTMLSelectElement>("combobox", { name: `Warnungen für ${department}` });
const chosen = (department: string) => select(department).selectedOptions[0]?.textContent;
const bar = () => screen.getByRole("region", { name: "Arbeitsanweisungen" });
const button = (name: string) => within(bar()).getByRole<HTMLButtonElement>("button", { name });
const rows = () =>
  within(screen.getByRole("list", { name: "Abteilungen" }))
    .getAllByRole("listitem")
    .map((row) => [...row.children].slice(0, 2).map(({ textContent }) => textContent));

const EMPTY = '{ "dslVersion": "0" }\n';
const never = { department: "org:vertrieb", choice: "never" } as const;

describe("the choices", () => {
  test("the company's, and every department's with its id and its warnings", async () => {
    const server = await serverOf(
      '{ "dslVersion": "0", "workInstructionWarnings": { "departments": { "lager": "always" } } }\n',
    );
    const { user, router } = await open(server);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(
      "Warnungen bei fehlenden Arbeitsanweisungen",
    );
    const tabs = screen.getByRole("navigation", { name: "Administration" });
    expect(
      within(tabs).getByRole("link", { name: "Arbeitsanweisungen" }).getAttribute("aria-current"),
    ).toBe("page");
    expect(pressed()).toEqual(["Automatisch"]);
    expect(
      screen.getByText(
        "Eine Abteilung bekommt die Warnungen, sobald sie eine eigene Arbeitsanweisung hat.",
      ),
    ).toBeTruthy();
    expect(rows()).toEqual([
      ["Einkaufeinkauf", "Keine Warnungen"],
      ["Lagerlager", "2 Warnungen"],
      ["Vertriebvertrieb", "1 Warnung"],
    ]);
    expect([chosen("Einkauf"), chosen("Lager"), chosen("Vertrieb")]).toEqual([
      "Wie das Unternehmen (Automatisch)",
      "Immer",
      "Wie das Unternehmen (Automatisch)",
    ]);
    expect([...select("Lager").options].map(({ textContent }) => textContent)).toEqual([
      "Wie das Unternehmen (Automatisch)",
      "Automatisch",
      "Immer",
      "Nie",
    ]);
    expect([button("Speichern").disabled, button("Verwerfen").disabled]).toEqual([true, true]);

    await user.click(screen.getByRole("link", { name: "2 Warnungen Lager" }));
    await holds(() => currentPath(router) === "/r/main/diagnostics");
    expect(router.state.location.search).toMatchObject({
      code: "C4V-DOC-006",
      department: "org:lager",
    });
  });

  test("all changes go out as one save, only the changed ones, and the numbers follow", async () => {
    const server = await serverOf(
      '{ "dslVersion": "0", "workInstructionWarnings": { "departments": { "lager": "never" } } }\n',
    );
    const { user } = await open(server);
    await user.click(within(company()).getByRole("button", { name: "Immer" }));
    expect(screen.getByText("Die Warnungen erscheinen von Anfang an.")).toBeTruthy();
    // What „as the company“ means follows the choice above at once.
    expect(chosen("Einkauf")).toBe("Wie das Unternehmen (Immer)");
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.selectOptions(select("Lager"), "Wie das Unternehmen (Immer)");
    // Changed and changed back: no change.
    await user.selectOptions(select("Einkauf"), "Nie");
    await user.selectOptions(select("Einkauf"), "Wie das Unternehmen (Immer)");
    expect(within(bar()).getByRole("status").textContent).toBe("3 Änderungen nicht gespeichert");
    expect(server.saves).toEqual([]);

    await user.click(button("Speichern"));
    await screen.findByText("Gespeichert. Die Warnungen sind neu berechnet.");
    expect(server.saves).toEqual([
      {
        company: "always",
        departments: [{ department: "org:lager", choice: null }, never],
      },
    ]);
    expect(JSON.parse(server.text())).toEqual({
      dslVersion: "0",
      workInstructionWarnings: { company: "always", departments: { vertrieb: "never" } },
    });
    expect(rows().map(([, warnings]) => warnings)).toEqual([
      "Keine Warnungen",
      "2 Warnungen",
      "Keine Warnungen",
    ]);
    expect(button("Speichern").disabled).toBe(true);
    // The button that had the focus is off: the focus stays in the bar.
    expect(document.activeElement).toBe(bar());
  });

  test("an answer that got lost: nobody knows, and once the list is read again nothing is left to save (#1020)", async () => {
    const server = await serverOf(EMPTY);
    let arrives = false;
    const { user, queryClient } = await open(server, {
      routes: async (request) => {
        if (request.method !== "PUT") return server.routes(request);
        if (arrives) await server.routes(request);
        return new Response("<h1>504</h1>", { status: 504 });
      },
    });
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.click(button("Speichern"));
    expect((await within(bar()).findByRole("alert")).textContent).toMatch(
      /nicht bekannt.* Versuchen Sie es noch einmal/,
    );
    expect(button("Speichern").disabled).toBe(false);
    arrives = true;
    await user.click(button("Speichern"));
    await screen.findByText("Keine ungespeicherten Änderungen");
    expect(within(bar()).queryByRole("alert")).toBeNull();
    expect(chosen("Vertrieb")).toBe("Nie");
    // It is no draft any more: what somebody else changes then is shown.
    await server.push(EMPTY);
    await queryClient.invalidateQueries();
    await waitFor(() => expect(chosen("Vertrieb")).toMatch(/^Wie das Unternehmen/));
  });

  test("a choice made while it saves stays unsaved, and „Speichern“ sends nothing twice", async () => {
    const server = await serverOf(EMPTY);
    let go: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      go = resolve;
    });
    const { user, queryClient } = await open(server, {
      routes: async (request) => {
        if (request.method === "PUT") await gate;
        return server.routes(request);
      },
    });
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.click(button("Speichern"));
    const saving = button("Wird gespeichert …");
    expect(document.activeElement).toBe(saving);
    await user.click(saving);
    await user.selectOptions(select("Lager"), "Immer");
    await act(async () => go());
    await within(bar()).findByText("1 Änderung nicht gespeichert");
    await queriesSettled(queryClient);
    expect(server.saves).toEqual([{ departments: [never] }]);
    expect([chosen("Vertrieb"), chosen("Lager")]).toEqual(["Nie", "Immer"]);
    expect(document.activeElement).toBe(select("Lager"));
  });
});

describe("unsaved changes", () => {
  test("„Verwerfen“ and leaving the page ask first", async () => {
    const server = await serverOf(EMPTY);
    const { user, router } = await open(server);
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.click(screen.getByRole("link", { name: "Bilder" }));
    const ask = await screen.findByRole("dialog", { name: "Änderungen verwerfen?" });
    expect(ask.textContent).toContain("Ihre Eingaben in „Arbeitsanweisungen“ gehen verloren.");
    await user.click(within(ask).getByRole("button", { name: "Weiter bearbeiten" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect([currentPath(router), chosen("Vertrieb")]).toEqual([PAGE, "Nie"]);

    await user.click(button("Verwerfen"));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Verwerfen" }),
    );
    await waitFor(() => expect(document.activeElement).toBe(bar()));
    expect(chosen("Vertrieb")).toBe("Wie das Unternehmen (Automatisch)");
    // Nothing is left to lose.
    await user.click(screen.getByRole("link", { name: "Bilder" }));
    await holds(() => currentPath(router) === "/admin/pictures");
    expect(server.saves).toEqual([]);
  });
});

describe("a save that fails", () => {
  test("main moved: the choice stays and the next save goes through", async () => {
    const server = await serverOf(EMPTY, { refuse: () => apiErrorResponse(409, "ref_changed") });
    const { user, queryClient } = await open(server);
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.click(button("Speichern"));
    expect((await within(bar()).findByRole("alert")).textContent).toBe(
      "main wurde inzwischen geändert. Speichern Sie noch einmal.",
    );
    await queriesSettled(queryClient);
    expect(chosen("Vertrieb")).toBe("Nie");
    server.refuse(undefined);
    await user.click(button("Speichern"));
    await screen.findByText("Gespeichert. Die Warnungen sind neu berechnet.");
    expect(within(bar()).queryByRole("alert")).toBeNull();
  });

  test("a department that is gone: the list is read again and its choice goes with it", async () => {
    const server = await serverOf(EMPTY);
    const { user } = await open(server);
    await user.selectOptions(select("Einkauf"), "Immer");
    server.refuse(() => {
      const { model } = server.main().result;
      delete (model.elements as Record<string, unknown>)["org:einkauf"];
      return apiErrorResponse(404, "element_not_found");
    });
    await user.click(button("Speichern"));
    expect((await within(bar()).findByRole("alert")).textContent).toBe(
      "Eine der Abteilungen gibt es auf main nicht mehr. Die Liste ist aktualisiert.",
    );
    expect(rows().map(([name]) => name)).toEqual(["Lagerlager", "Vertriebvertrieb"]);
    expect(button("Speichern").disabled).toBe(true);
  });

  test.each([
    ["conflict", 409, /^Die Datei c4visual\.json ist nicht lesbar\./],
    ["internal_error", 500, /^Das hat nicht geklappt\./],
  ] as const)("%s reads in words and keeps the choice", async (code, status, text) => {
    const server = await serverOf(EMPTY, { refuse: () => apiErrorResponse(status, code) });
    const { user } = await open(server);
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.click(button("Speichern"));
    expect((await within(bar()).findByRole("alert")).textContent).toMatch(text);
    expect(chosen("Vertrieb")).toBe("Nie");
  });

  test("saved, but not read again: it says so and does not show the old state as saved", async () => {
    const server = await serverOf(EMPTY);
    let broken = false;
    const { user } = await open(server, {
      routes: (request) => {
        if (broken && request.method === "GET" && request.url.endsWith("/model"))
          return apiErrorResponse(500, "internal_error");
        if (request.method === "PUT") broken = true;
        return server.routes(request);
      },
    });
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.click(button("Speichern"));
    expect(await screen.findByText("Die Einstellungen konnten nicht geladen werden.")).toBeTruthy();
    expect(screen.queryByText(/^Gespeichert\./)).toBeNull();
    expect(chosen("Vertrieb")).toBe("Nie");
    broken = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    await waitFor(() => expect(button("Speichern").disabled).toBe(true));
    expect(chosen("Vertrieb")).toBe("Nie");
  });
});

describe("without choices", () => {
  test.each([
    ["a comment in the file", '{\n  // Sprache\n  "dslVersion": "0"\n}\n'],
    ["an unknown version", '{ "dslVersion": "9" }\n'],
  ])("%s: the file cannot be read, and nothing can be chosen", async (_, text) => {
    await open(await serverOf(text));
    expect(
      screen.getByText(
        "Die Datei c4visual.json ist nicht lesbar. Ein Experte kann sie im Editor korrigieren.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.queryByRole("button", { name: "Speichern" })).toBeNull();
    expect(screen.queryByText("Es gibt noch keine Abteilungen.")).toBeNull();
  });

  test("no main yet", async () => {
    await open(await serverOf(EMPTY), {
      routes: ({ url }) =>
        url.startsWith("/api/v1/refs/main/") ? apiErrorResponse(404, "ref_not_found") : undefined,
    });
    expect(screen.getByText("Es gibt noch keinen Arbeitsbereich.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Speichern" })).toBeNull();
  });

  test("no departments: the company's choice can still be made", async () => {
    const files = new Map([[SETTINGS, EMPTY]]);
    const result = await compile(files);
    await open(await serverOf(EMPTY), {
      routes: undefined,
      workspace: { result, files, commit: PARENT },
    });
    expect(screen.getByText("Es gibt noch keine Abteilungen.")).toBeTruthy();
    expect(pressed()).toEqual(["Automatisch"]);
  });

  test("a failed read offers another try", async () => {
    const server = await serverOf(EMPTY);
    let broken = true;
    const { user } = await open(server, {
      routes: (request) =>
        broken && request.url.startsWith("/api/v1/refs/main/")
          ? apiErrorResponse(500, "internal_error")
          : server.routes(request),
    });
    expect(screen.getByRole("alert").textContent).toBe(
      "Die Einstellungen konnten nicht geladen werden.",
    );
    broken = false;
    await user.click(screen.getByRole("button", { name: "Erneut versuchen" }));
    expect(await screen.findByRole("list", { name: "Abteilungen" })).toBeTruthy();
  });
});

describe("who sees it", () => {
  test("not an admin: the note, and nothing fetched", async () => {
    const server = await serverOf(EMPTY);
    const { fetchMock } = await open(server, { session: session({ role: "expert" }) });
    expect(screen.getByText("Nur für Administratoren.")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Ganzes Unternehmen" })).toBeNull();
    expect(apiCalls(fetchMock).filter((call) => call.includes("/refs/main/"))).toEqual([]);
  });

  test("a role dropped meanwhile: the save is refused and the note shows", async () => {
    const server = await serverOf(EMPTY, { refuse: () => apiErrorResponse(403, "forbidden") });
    const { user } = await open(server);
    await user.selectOptions(select("Vertrieb"), "Nie");
    await user.click(button("Speichern"));
    expect(await screen.findByText("Nur für Administratoren.")).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  test("the palette opens it, in English too", async () => {
    const server = await serverOf(EMPTY);
    const { user, router } = await open(server, { url: "/admin/colours", locale: "en" });
    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Command palette" });
    await user.click(within(palette).getByRole("option", { name: /^Work instructions/ }));
    await holds(() => currentPath(router) === PAGE);
    const list = await screen.findByRole("list", { name: "Departments" });
    expect(within(list).getByRole("link", { name: "1 warning Vertrieb" })).toBeTruthy();
    expect(
      within(list).getByRole("combobox", { name: "Warnings for Vertrieb" }).textContent,
    ).toContain("As the company (Automatic)");
  });
});
