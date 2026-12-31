// The data dictionary among the sources of a system (#664): naming it, bringing a list in, what a new one changes, and what readers see.
import type { DictionaryReport, KnowledgeSource } from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeAll, expect, onTestFinished, test, vi } from "vitest";
import { FileLost, FileUnsure, sendDictionary } from "../src/features/knowledge/knowledge-data";
import { type ApiRequest, apiErrorResponse, json, REFS, renderApp, session } from "./helpers";
import { queriesSettled } from "./settle";

const ID = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const PLACE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0003";
const AT = "2026-11-03T08:00:00.000Z";
const LIST = `/api/v1/knowledge/sources/${ID}`;

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    'company muster "Muster" {}\nsystem erp "ERP" {\n  category erp\n  module pps "PPS" {}\n}\n',
  ],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

type Details = NonNullable<KnowledgeSource["details"]>;
type Maintenance = NonNullable<Details["maintenance"]>;

const PLACES = [
  { database: "ERP", schema: "dbo", tables: 1234 },
  { database: null, schema: null, tables: 2 },
];
const dictionary = (
  over: Partial<Maintenance> = {},
  live: Details["live"] = {
    state: STATE,
    pages: 1236,
    since: AT,
    incomplete: false,
    dictionary: { columns: 24_000, places: PLACES, placeCount: 7, uploadedAt: AT },
  },
): KnowledgeSource => ({
  id: ID,
  element: "element:erp",
  name: "Tabellen und Spalten",
  ai: true,
  details: {
    kind: "dictionary",
    publisher: "own",
    version: null,
    language: null,
    licence: null,
    rightsHolder: null,
    responsible: null,
    ended: false,
    outdatedMonths: 12,
    live,
    maintenance: {
      basis: { basis: "own-database", text: "Auszug vom Juli", by: "Eva Beispiel", at: AT },
      aiAnswer: { by: "Eva Beispiel", at: AT },
      open: null,
      failed: null,
      ...over,
    },
  },
});
const OPEN: NonNullable<Maintenance["open"]> = {
  id: STATE,
  status: "complete",
  reason: null,
  preparedBy: "Eva Beispiel",
  preparedKind: "person",
  since: AT,
  changedAt: AT,
  visible: true,
};
const REPORT: DictionaryReport = {
  added: {
    tables: 3,
    columns: 12,
    examples: ["NEU_10", "NEU_7", "NEU_1"].map((name) => ({
      database: "ERP",
      schema: "dbo",
      name,
    })),
  },
  changed: { tables: 2, columns: 3, examples: [{ database: null, schema: null, name: "KOPF" }] },
  gone: { tables: 0, columns: 4, examples: [] },
  same: 1233,
  columns: 24_008,
  places: PLACES,
  placeCount: 2,
  unread: { "no-table": 30, twice: 1 },
  unreadExamples: [
    { sheet: null, row: 7, code: "no-table" },
    { sheet: "Teil 2", row: 1200, code: "twice" },
  ],
  cut: 2,
  ignoredColumns: ["Zeilen"],
  ignoredSheets: [],
};

async function open(
  sources: KnowledgeSource[],
  options: {
    readonly role?: "viewer" | "expert";
    readonly url?: string;
    readonly container?: boolean;
    readonly answer?: (request: ApiRequest) => Response | undefined;
  } = {},
) {
  const asked: ApiRequest[] = [];
  const app = await renderApp({
    url: options.url ?? "/r/main/e/element%3Aerp",
    session: session({ role: options.role ?? "expert" }),
    refs: REFS,
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes: (request) => {
      if (!request.url.startsWith("/api/v1/knowledge")) return undefined;
      if (request.method !== "GET") asked.push(request);
      const answer = options.answer?.(request);
      if (answer !== undefined) return answer;
      if (request.method === "PUT" && request.url === `${LIST}/ai`) return json(200, sources[0]);
      if (request.url.includes("?"))
        return json(200, { sources, container: options.container ?? true });
      if (request.url === `${LIST}/state`)
        return json(200, {
          ...OPEN,
          pages: 1237,
          live: STATE,
          dictionary: REPORT,
          answers: { basis: "own-database", text: "Auszug vom Juli", ai: true },
          report: {
            added: 0,
            changed: 0,
            same: 0,
            gone: 0,
            lost: {},
            unread: {},
            unreadExamples: [],
            removed: 0,
          },
        });
      return undefined;
    },
  });
  await queriesSettled(app.queryClient);
  return { ...app, asked, region: await screen.findByRole("region", { name: "Wissensquellen" }) };
}

test("readers see what was brought in, and nothing to press", async () => {
  const one = dictionary();
  const { region } = await open(
    [{ ...one, details: { ...(one.details as Details), maintenance: null } }],
    {
      role: "viewer",
    },
  );
  expect(region.textContent).toContain(
    "1.236 Tabellen mit 24.000 Spalten, hochgeladen am 03.11.2026. Eingelesen: ERP.dbo (1.234), ohne Angabe (2) und 5 weitere",
  );
  expect(within(region).queryAllByRole("button")).toEqual([]);
  // One way on: to its tables.
  const links = within(region).getAllByRole("link");
  expect(links.map((link) => link.getAttribute("href"))).toEqual([`/r/main/e/knowledge/${one.id}`]);
});

test("a system takes one dictionary, with its own basis; a module takes none", async () => {
  const kinds = async () => {
    const options = within(await screen.findByLabelText("Art")).getAllByRole("option");
    return options.map(({ textContent }) => textContent);
  };
  const system = await open([]);
  await system.user.click(screen.getByRole("button", { name: "Wissensquelle anlegen" }));
  expect(await kinds()).toEqual(["Dateien", "Wiki", "Datenlexikon"]);
  await system.user.selectOptions(screen.getByLabelText("Art"), "dictionary");
  expect(screen.getByLabelText<HTMLInputElement>("Name").value).toBe("Tabellen und Spalten");
  const bases = within(screen.getByLabelText("Grundlage der Kopie")).getAllByRole("option");
  const names = bases.map(({ textContent }) => textContent);
  expect(names).toContain("Auszug aus unserer eigenen Datenbank");
  expect(names).not.toContain("Eigenes Dokument");
  expect(screen.getByRole("dialog").textContent).toContain("Vertrag mit dem Hersteller kann auch");
  system.unmount();
  const second = await open([dictionary()]);
  await second.user.click(screen.getByRole("button", { name: "Wissensquelle anlegen" }));
  expect(await kinds()).toEqual(["Dateien", "Wiki"]);
  second.unmount();
  const module = await open([], { url: "/r/main/e/element%3Aerp.pps" });
  await module.user.click(screen.getByRole("button", { name: "Wissensquelle anlegen" }));
  expect(await kinds()).toEqual(["Dateien", "Wiki"]);
});

test("before a list is used the question says which answers hold with it (#943)", async () => {
  const { user, region, asked } = await open([dictionary({ open: OPEN })]);
  await user.click(await within(region).findByRole("button", { name: "Neuen Stand verwenden" }));
  const dialog = await screen.findByRole("dialog");
  expect(dialog.textContent).toContain(
    "Mit der Liste gelten: Auszug aus unserer eigenen Datenbank (Auszug vom Juli). Auszüge an eine KI: Ja.",
  );
  await user.click(within(dialog).getByRole("button", { name: "Neuen Stand verwenden" }));
  await waitFor(() =>
    expect(asked[0]?.body).toMatchObject({
      answers: { basis: "own-database", text: "Auszug vom Juli", ai: true },
    }),
  );
});

/** Opens the dialog and chooses a file of five bytes. */
async function choose({ user, region }: Awaited<ReturnType<typeof open>>) {
  await user.click(within(region).getByRole("button", { name: "Neue Liste einlesen" }));
  const dialog = within(await screen.findByRole("dialog", { name: "Liste einlesen" }));
  const file = new File(["a;b\\n1"], "liste.csv");
  await user.upload(dialog.getByLabelText("Datei mit Tabellen und Spalten"), file);
  return { dialog, file };
}

test("a list is not used while its details are those of a newer one", async () => {
  let isApart = true;
  const { region, queryClient } = await open([dictionary({ open: OPEN })], {
    answer: ({ url }) =>
      isApart && url === `${LIST}/state`
        ? json(200, {
            ...{ ...OPEN, changedAt: "2027-01-01T08:00:00.000Z", pages: 5, live: STATE },
            ...{ dictionary: REPORT, answers: { basis: "own-database", text: "x", ai: true } },
            report: {
              ...{ added: 0, changed: 0, same: 0, gone: 0, lost: {}, unread: {}, removed: 0 },
              unreadExamples: [],
            },
          })
        : undefined,
  });
  await waitFor(() => expect(region.textContent).toContain("Eva Beispiel"));
  const use = () => within(region).queryByRole("button", { name: "Neuen Stand verwenden" });
  expect(use()).toBeNull();
  isApart = false;
  await queryClient.invalidateQueries();
  await waitFor(() => expect(use()).not.toBeNull());
});

test("a new list confirms the last answers and is sent again when it broke off", async () => {
  let sent = 0;
  const world = await open([dictionary()], {
    answer: ({ method, url }) => {
      if (method === "POST") return json(201, { place: PLACE });
      if (method !== "PUT" || !url.endsWith(PLACE)) return undefined;
      sent++;
      return json(200, { job: STATE, lost: sent === 1 });
    },
  });
  const { dialog, file } = await choose(world);
  await world.user.click(dialog.getByRole("button", { name: "Einlesen" }));
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  const upload = `/api/v1/knowledge/uploads/${PLACE}`;
  expect(world.asked.map(({ method, url }) => `${method} ${url}`)).toEqual([
    `POST ${LIST}/dictionary`,
    `PUT ${upload}`,
    `POST ${LIST}/dictionary`,
    `PUT ${upload}`,
  ]);
  expect(world.asked[0]?.body).toEqual({
    basis: "own-database",
    text: "Auszug vom Juli",
    ai: true,
    bytes: file.size,
    seen: { basis: { basis: "own-database", text: "Auszug vom Juli" }, ai: true },
  });
  // The second try, too: somebody may have answered between the two.
  expect(world.asked[2]?.body).toEqual(world.asked[0]?.body);
});

test.each([
  ["the own „Nein“ is saved and no news, the new basis is", true, "Grundlage der Kopie"],
  [
    "without an answer to what holds now it is a refusal all the same",
    false,
    "konnte nicht geladen",
  ],
])("a list that is refused: %s (#1040)", async (_, isRead, says) => {
  const one = dictionary();
  const basis = { basis: "own-database", text: "Auszug vom August", by: "Max Muster", at: AT };
  const world = await open([one], {
    answer: ({ method, url }) => {
      if (method === "POST") return apiErrorResponse(409, "knowledge_answers_changed");
      if (method !== "GET" || url !== LIST) return undefined;
      const maintenance = { ...one.details?.maintenance, basis };
      return isRead
        ? json(200, { ...one, ai: false, details: { ...one.details, maintenance } })
        : new Response("<h1>504</h1>", { status: 504 });
    },
  });
  const { dialog } = await choose(world);
  await world.user.click(dialog.getByRole("radio", { name: "Nein" }));
  await world.user.click(dialog.getByRole("button", { name: "Einlesen" }));
  const note = (await dialog.findByRole("alert")).textContent;
  expect(note).toContain(says);
  expect(note).not.toMatch(/Auszüge an eine KI|ist nicht bekannt/);
  expect(dialog.getByRole<HTMLInputElement>("radio", { name: "Nein" }).checked).toBe(true);
});

test("a „Nein“ of somebody else stops the list: it is not sent again by itself, and the window shows it (#1016)", async () => {
  const one = dictionary();
  let isNo = false;
  const world = await open([one], {
    answer: ({ method, url, body }) => {
      if (method === "GET" && url === LIST) return json(200, { ...one, ai: !isNo });
      if (method === "PUT") return apiErrorResponse(409, "knowledge_answers_changed");
      if (method !== "POST") return undefined;
      // Said after the place was given out: the first bytes are refused.
      const { seen } = body as { seen: { ai: boolean } };
      if (isNo && seen.ai) return apiErrorResponse(409, "knowledge_answers_changed");
      isNo = true;
      return json(201, { place: PLACE });
    },
  });
  const { dialog } = await choose(world);
  const send = dialog.getByRole<HTMLButtonElement>("button", { name: "Einlesen" });
  await world.user.click(send);
  const note = await dialog.findByRole("alert");
  expect(note.textContent).toBe(
    "Noch nichts eingelesenInzwischen geändert: Auszüge an eine KI, vorher Ja, jetzt Nein.Prüfen Sie die Antworten hier, bevor Sie noch einmal auf „Einlesen“ klicken.",
  );
  expect(world.asked.map(({ method }) => method)).toEqual(["POST", "PUT"]);
  expect(dialog.getByRole<HTMLInputElement>("radio", { name: "Nein" }).checked).toBe(true);
  // The file is still chosen, and „Ja“ can be said against the „Nein“ that everybody sees now.
  await world.user.click(dialog.getByRole("radio", { name: "Ja" }));
  await waitFor(() => expect(send.disabled).toBe(false), { timeout: 2000 });
  await world.user.click(send);
  await waitFor(() => expect(world.asked).toHaveLength(4));
  expect(world.asked[2]?.body).toMatchObject({ ai: true, seen: { ai: false } });
});

test("a connection that breaks counts as lost, and after three times it ends", async () => {
  let places = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.endsWith("/dictionary")) throw new TypeError("connection reset");
    places++;
    return json(201, { place: PLACE });
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  const answers = { basis: "own-database", text: "Auszug vom Juli", ai: false } as const;
  const seen = undefined;
  const sending = sendDictionary({ source: ID, file: new File(["a"], "a.csv"), answers, seen }, 1);
  await expect(sending).rejects.toBeInstanceOf(FileLost);
  expect(places).toBe(3);
});

test("the page of a proxy counts as lost, too, and a file that is read meanwhile may be this one (#1020)", async () => {
  let places = 0;
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.endsWith("/dictionary")) return new Response("<h1>504</h1>", { status: 504 });
    places++;
    return places === 1 ? json(201, { place: PLACE }) : apiErrorResponse(409, "knowledge_busy");
  });
  onTestFinished(() => void vi.unstubAllGlobals());
  const answers = { basis: "own-database", text: "Auszug vom Juli", ai: false } as const;
  const send = () =>
    sendDictionary({ source: ID, file: new File(["a"], "a.csv"), answers, seen: undefined }, 1);
  await expect(send()).rejects.toBeInstanceOf(FileUnsure);
  expect(places).toBe(2);
  // Somebody else's file, before anything was sent.
  await expect(send()).rejects.toMatchObject({ code: "knowledge_busy" });
});

test("without a file nothing is sent", async () => {
  const { user, region, asked } = await open([dictionary()]);
  await user.click(within(region).getByRole("button", { name: "Neue Liste einlesen" }));
  await user.click(await screen.findByRole("button", { name: "Einlesen" }));
  expect(screen.getByRole("dialog").textContent).toContain("Bitte wählen Sie eine Datei.");
  expect(asked).toEqual([]);
});

test.each([
  ["knowledge_busy", 409, undefined, "Gerade wird eine andere Datei gelesen"],
  ["knowledge_no_container", 409, undefined, "Wissens-Container ist gerade nicht verbunden"],
  ["payload_too_large", 413, { maxBytes: 100 * 2 ** 20 }, "Erlaubt sind 100 MB"],
  ["knowledge_state_open", 409, undefined, "schon eine neue Liste vor"],
  ["internal_error", 500, undefined, "konnte nicht übertragen werden"],
] as const)("a refused upload says what helps: %s", async (code, status, details, text) => {
  const world = await open([dictionary()], {
    answer: ({ method }) =>
      method === "POST" ? apiErrorResponse(status, code, details) : undefined,
  });
  const { dialog } = await choose(world);
  await world.user.click(dialog.getByRole("button", { name: "Einlesen" }));
  expect((await dialog.findByRole("alert")).textContent).toContain(text);
});

test("the preview says what changes, which rows were left out and what was ignored", async () => {
  const { region } = await open([dictionary({ open: OPEN })]);
  await waitFor(() => expect(region.textContent).toContain("1.237 Tabellen mit 24.008 Spalten."));
  const rows = within(region).getAllByRole("row");
  expect(rows.map(({ textContent }) => textContent)).toEqual([
    "TabellenSpalten",
    "Neu312",
    "Geändert23",
    "Fällt weg04",
  ]);
  for (const text of [
    "Neue TabellenERP.dbo.NEU_1ERP.dbo.NEU_7ERP.dbo.NEU_10",
    "Geänderte TabellenKOPFund 1 weitere",
    "31 Zeilen wurden nicht gelesen",
    "Zeile 7: keine Tabelle angegeben",
    "Blatt „Teil 2“, Zeile 1.200: diese Spalte hat die Tabelle schon",
    "und 29 weitere",
    "2 Beschreibungen oder Datentypen waren zu lang",
    "Nicht gelesene Spalten der Datei: Zeilen",
  ])
    expect(region.textContent).toContain(text);
  // The decision stands right below the numbers, whatever the lists hold.
  const use = within(region).getByRole("button", { name: "Neuen Stand verwenden" });
  const lists = within(region).getByText("Neue Tabellen");
  expect(use.compareDocumentPosition(lists)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  // While it waits for the decision there is no room for another one.
  expect(within(region).queryByRole("button", { name: "Neue Liste einlesen" })).toBeNull();
});

test("a failed attempt says why until the next one, and without the container nothing can come in", async () => {
  const failed = { id: STATE, reason: "list-headers" as const, at: AT };
  const first = await open([dictionary({ failed })]);
  expect(first.region.textContent).toContain("Der letzte Versuch am 03.11.2026 ist gescheitert.");
  expect(first.region.textContent).toContain("fehlen die Überschriften für Tabelle und Spalte");
  first.unmount();
  const { region } = await open([dictionary()], { container: false });
  expect(within(region).queryByRole("button", { name: "Neue Liste einlesen" })).toBeNull();
});

test.each([
  ["the container is busy", () => apiErrorResponse(409, "knowledge_busy")],
  ["the list is too large", () => apiErrorResponse(413, "payload_too_large")],
  ["there is no container", () => apiErrorResponse(409, "knowledge_no_container")],
])(
  "%s: the „Nein“ is saved all the same, once, and the window says so (#1045)",
  async (_, refused) => {
    const world = await open([dictionary()], {
      answer: ({ method }) => (method === "POST" ? refused() : undefined),
    });
    const { dialog } = await choose(world);
    await world.user.click(dialog.getByRole("radio", { name: "Nein" }));
    await world.user.click(dialog.getByRole("button", { name: "Einlesen" }));
    await dialog.findByRole("alert");
    expect(world.asked.map(({ method, url }) => `${method} ${url}`)).toEqual([
      `PUT ${LIST}/ai`,
      `POST ${LIST}/dictionary`,
    ]);
    expect(world.asked[1]?.body).toMatchObject({ ai: false, seen: { ai: false } });
    expect(dialog.getByRole("status").textContent).toBe(
      "Ihr Nein bei der KI ist gespeichert und gilt schon. Neu eingelesen ist noch nichts.",
    );
  },
);
