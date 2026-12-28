// Reading a site into a source (#662): the look before the start, what a site says no with, and how far the reading is.
import type {
  KnowledgeSiteClosed,
  KnowledgeSiteLooked,
  KnowledgeSiteProgress,
  KnowledgeSiteResponse,
  KnowledgeSource,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeAll, expect, test } from "vitest";
import { type ApiRequest, apiErrorResponse, json, REFS, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const ID = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const LOOK = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0003";
const AT = "2026-11-03T08:00:00.000Z";
const START = "https://wiki.example.com/doku/";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  ["catalog/catalog.c4v", 'company muster "Muster" {}\nsystem erp "ERP" {\n  category erp\n}\n'],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

const LOOKED: KnowledgeSiteLooked = {
  title: "Wiki",
  pages: 7200,
  onlyQueries: false,
  licences: ["https://cc.example/by"],
  pause: 2,
  reservations: true,
};
const READING: KnowledgeSiteProgress = {
  start: START,
  pictures: false,
  status: "reading",
  byPerson: false,
  closed: null,
  left: 1234,
  pause: 2,
  startedAt: AT,
};

type Kind = NonNullable<KnowledgeSource["details"]>["kind"];
const source = (isReading: boolean, kind: Kind = "wiki", isAnswered = true): KnowledgeSource => ({
  id: ID,
  element: "element:erp",
  name: "Hersteller-Wiki",
  ai: false,
  details: {
    ...{ kind, publisher: "vendor", version: null, language: null, licence: null },
    ...{ rightsHolder: null, responsible: null, ended: false, live: null },
    maintenance: {
      basis: isAnswered ? { basis: "licence", text: "CC BY", by: "Eva Beispiel", at: AT } : null,
      aiAnswer: isAnswered ? { by: "Eva Beispiel", at: AT } : null,
      open: isReading
        ? {
            ...{ id: STATE, status: "filling", reason: null, preparedKind: "person" },
            ...{ preparedBy: "Eva Beispiel", since: AT, changedAt: AT, visible: false },
          }
        : null,
      failed: null,
    },
  } as KnowledgeSource["details"],
});

function server(options: {
  readonly answer?: KnowledgeSiteLooked | KnowledgeSiteClosed;
  readonly progress?: KnowledgeSiteProgress | null;
  readonly site?: Partial<KnowledgeSiteResponse>;
  readonly source?: KnowledgeSource;
  readonly refused?: "knowledge_site_busy";
}) {
  let progress = options.progress ?? null;
  const asked: { url: string; body: unknown }[] = [];
  const { answer } = options;
  const routes = ({ method, url, body }: ApiRequest): Response | undefined => {
    if (!url.startsWith("/api/v1/knowledge/sources")) return undefined;
    if (method === "GET" && url.includes("?"))
      return json(200, {
        sources: [options.source ?? source(progress !== null)],
        container: true,
      });
    const path = url.replace(`/api/v1/knowledge/sources/${ID}`, "");
    if (method !== "GET") asked.push({ url: path, body });
    const site = () =>
      json(200, { hosts: ["wiki.example.com:443"], container: true, progress, ...options.site });
    if (method === "GET" && path === "/site") return site();
    const isClosed = answer !== undefined && "closed" in answer;
    const look = { id: LOOK, start: START, pictures: false, looked: null, closed: null };
    if (method === "GET" && path.includes(LOOK))
      return json(200, {
        ...look,
        status: isClosed ? "closed" : "looked",
        ...(isClosed ? { closed: answer } : { looked: answer }),
      });
    if (path.endsWith("/pause")) progress = { ...READING, status: "paused", byPerson: true };
    else if (path.endsWith("/continue") || path.endsWith("/start")) {
      if (options.refused) return apiErrorResponse(409, options.refused);
      progress = READING;
    } else if (method === "POST") return json(201, { ...look, status: "waiting" });
    else return apiErrorResponse(404, "not_found");
    return site();
  };
  return { routes, asked };
}

async function open(api: ReturnType<typeof server>, role: "keyuser" | "expert" = "expert") {
  const app = await renderApp({
    url: "/r/main/e/element%3Aerp",
    session: session({ role }),
    refs: REFS,
    routes: api.routes,
    workspace: { result, files: FILES, commit: "2".repeat(40) },
  });
  await queriesSettled(app.queryClient);
  return app;
}
const panel = () => screen.findByRole("region", { name: "Wissensquellen" });
const READ = "Seiten aus dem Internet in „Hersteller-Wiki“ lesen";

/** Opens the dialog and looks at `address`. */
async function look(api: ReturnType<typeof server>, address = START) {
  const { user } = await open(api);
  await user.click(within(await panel()).getByRole("button", { name: READ }));
  const element = await screen.findByRole("dialog");
  const dialog = within(element);
  await user.click(dialog.getByLabelText("Adresse, unter der gelesen wird"));
  await user.paste(address);
  await user.click(dialog.getByRole("button", { name: "Website ansehen" }));
  return { user, element, dialog };
}

test("first the look, with what it will take; then the start, and the card says how far it is", async () => {
  const api = server({ answer: LOOKED });
  const { user, element, dialog } = await look(api);
  const start = await dialog.findByRole("button", { name: "Lesen starten" });
  for (const text of [
    "Gefunden: „Wiki“",
    "7.200 nach der Übersicht der Website",
    // 7200 pages, two seconds each.
    "Mindestens 4 Stunden.",
    "Vom Admin erlaubt: wiki.example.com.",
    "mit 2 Sekunden Pause",
    "https://cc.example/by",
    "übersteht Neustarts",
  ])
    expect(element.textContent).toContain(text);
  expect(element.textContent).not.toContain("tdmrep");
  await user.click(start);
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(api.asked.map(({ body }) => body)).toEqual([
    { start: START, pictures: false },
    { look: LOOK },
  ]);
  const region = await panel();
  await waitFor(() =>
    expect(region.textContent).toContain(
      "Noch 1.234 Seiten auf der Liste. Das dauert noch mindestens 42 Minuten.",
    ),
  );
});

test.each([
  [1, "Höchstens eine Seite pro Sekunde, 1.000 Seiten dauern also mindestens 17 Minuten."],
  [10, "Höchstens eine Seite alle 10 Sekunden, 1.000 Seiten dauern also mindestens 3 Stunden."],
])("without a number of pages it says what a thousand take, at %d seconds", async (pause, text) => {
  const { element, dialog } = await look(server({ answer: { ...LOOKED, pages: null, pause } }));
  await dialog.findByRole("button", { name: "Lesen starten" });
  expect(element.textContent).toContain(text);
});

test("says it when the file with reservations could not be asked for", async () => {
  const { element, dialog } = await look(server({ answer: { ...LOOKED, reservations: false } }));
  await dialog.findByRole("button", { name: "Lesen starten" });
  expect(element.textContent).toContain("Ob sich die Website Rechte vorbehält, ließ sich nicht");
});

test.each<[KnowledgeSiteClosed | KnowledgeSiteLooked, string, boolean]>([
  [{ closed: "robots" }, "verbietet Programmen in ihrer robots.txt", true],
  [{ closed: "reserved" }, "behält sich in maschinenlesbarer Form Rechte", true],
  [{ closed: "robots-unreachable", failure: "host" }, "Ein Admin muss C4V_KNOWLEDGE_HOSTS", false],
  [{ closed: "unreachable", failure: "connection" }, "war nicht zu erreichen", false],
  [{ ...LOOKED, onlyQueries: true }, "nur Adressen mit Fragezeichen", true],
])(
  "%o is not started, and the other way is named where there is one",
  async (answer, text, zip) => {
    const { element, dialog } = await look(server({ answer }));
    await waitFor(() => expect(element.textContent).toContain(text));
    expect(element.textContent?.includes("Zip-Datei")).toBe(zip);
    expect(dialog.queryByRole("button", { name: "Lesen starten" })).toBeNull();
  },
);

test.each([
  ["http://wiki.example.com/", "Diese Adresse ist nicht erlaubt."],
  ["https://andere.example.com/", "Diese Adresse ist nicht erlaubt."],
  ["https://wiki.example.com/?title=a", "Eine Adresse mit Fragezeichen lässt sich nicht lesen."],
])("%s is not asked for at all", async (address, text) => {
  const api = server({ answer: LOOKED });
  const { element } = await look(api, address);
  expect(element.textContent).toContain(text);
  expect(document.activeElement).toBe(within(element).getByRole("textbox"));
  expect(api.asked).toEqual([]);
});

test("another address after the look needs another look", async () => {
  const { user, dialog } = await look(server({ answer: LOOKED }));
  await dialog.findByRole("button", { name: "Lesen starten" });
  await user.type(dialog.getByRole("textbox"), "a");
  expect(dialog.queryByRole("button", { name: "Lesen starten" })).toBeNull();
  expect(dialog.getByRole("button", { name: "Website ansehen" }).hasAttribute("disabled")).toBe(
    false,
  );
});

test("only one site is read at a time, and the dialog says so", async () => {
  const { user, element, dialog } = await look(
    server({ answer: LOOKED, refused: "knowledge_site_busy" }),
  );
  await user.click(await dialog.findByRole("button", { name: "Lesen starten" }));
  await waitFor(() => expect(element.textContent).toContain("schon eine andere Website gelesen"));
});

test("a reading is stopped and goes on", async () => {
  const api = server({ progress: READING });
  const { user } = await open(api);
  const region = await panel();
  await user.click(await within(region).findByRole("button", { name: "Lesen anhalten" }));
  const goOn = await within(region).findByRole("button", { name: "Weiterlesen" });
  expect(region.textContent).toContain("Neuer Stand, angehalten");
  await user.click(goOn);
  await within(region).findByRole("button", { name: "Lesen anhalten" });
  expect(api.asked.map(({ url }) => url)).toEqual(["/site/pause", "/site/continue"]);
});

test("a reading that came to a stop says why", async () => {
  const progress = { ...READING, status: "paused", closed: { closed: "bot-check" } } as const;
  await open(server({ progress }));
  const region = await panel();
  await waitFor(() => expect(region.textContent).toContain("ist stehen geblieben"));
  expect(region.textContent).toContain("weist Programme ab");
  // No way around it: the site is asked again.
  expect(region.textContent).toContain("wird die Website zuerst wieder gefragt");
  expect(region.textContent).not.toContain("Das dauert noch");
  expect(within(region).getByRole("button", { name: "Noch einmal versuchen" })).toBeDefined();
  expect(within(region).queryByRole("button", { name: "Weiterlesen" })).toBeNull();
});

test("offered only for a wiki with both answers, to those who maintain it, and with a host", async () => {
  const cases: [Parameters<typeof server>[0], "keyuser" | "expert"][] = [
    [{ source: source(false, "files") }, "expert"],
    [{ source: source(false, "wiki", false) }, "expert"],
    [{ site: { container: false } }, "expert"],
    [{}, "keyuser"],
  ];
  for (const [options, role] of cases) {
    const { unmount } = await open(server(options), role);
    expect(within(await panel()).queryByRole("button", { name: READ })).toBeNull();
    unmount();
  }
  await open(server({ site: { hosts: [] } }));
  const region = await panel();
  expect(region.textContent).toContain("C4V_KNOWLEDGE_HOSTS");
  expect(within(region).queryByRole("button", { name: READ })).toBeNull();
});
