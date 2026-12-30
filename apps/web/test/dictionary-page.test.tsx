// The tables and columns of a system's database (#666): the search, one table beside the model, where the two differ, and what the other modes see.
import type {
  DictionaryDifferencesResponse,
  DictionaryHit,
  DictionaryTableResponse,
  KnowledgeSource,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeAll, expect, test } from "vitest";
import {
  type ApiRequest,
  apiErrorResponse,
  json,
  REFS,
  refInfo,
  renderApp,
  session,
} from "./helpers";
import { queriesSettled } from "./settle";

const ID = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const AT = "2026-11-03T08:00:00.000Z";
const key = (digit: string) => digit.repeat(32);
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    `company muster "Muster" {}
system erp "ERP" { category erp }
system lvs "LVS" {
  category wms
  properties {
    lifecycle "active"
  }
  module scan "Scannen" { }
}
masterData kunde "Kunde" {
  group stamm "Stamm" { leading erp }
  field nummer "Kundennummer" { type text }
}
schema erp_db "ERP-Datenbank" {
  system erp
  table kunden "Kundentabelle" {
    column kdnr "KDNR" { type "varchar(10)" maps kunde.nummer }
    column name "NAME1" { type "varchar(40)" }
  }
}
`,
  ],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

const source = (over: object = {}): KnowledgeSource => ({
  ...{ id: ID, element: "element:erp", name: "Tabellen und Spalten", ai: false },
  details: {
    ...{ kind: "dictionary", publisher: "own", version: null, language: null, licence: null },
    ...{ rightsHolder: null, responsible: null, ended: false, outdatedMonths: 12 },
    live: {
      ...{ state: STATE, pages: 2, since: AT, incomplete: false },
      dictionary: {
        ...{ columns: 5, placeCount: 1, uploadedAt: AT },
        places: [{ database: "ERPDB", schema: "dbo", tables: 2 }],
      },
    },
    maintenance: null,
    ...over,
  },
});
const names = { database: "ERPDB", schema: "dbo" };
const hit = (digit: string, name: string, over: Partial<DictionaryHit> = {}): DictionaryHit => ({
  ...{ key: key(digit), ...names, name, columns: 3, match: null, found: [] },
  ...over,
});
const TABLE: DictionaryTableResponse = {
  ...{ key: key("a"), ...names, name: "KNA1", uploadedAt: AT },
  columns: [
    { name: "KDNR", type: "varchar(10)", key: true, description: "Nummer <b>des</b> Kunden" },
    { name: "LAND1", type: null, key: null, description: null },
  ],
};

function server(options: {
  readonly source?: KnowledgeSource;
  readonly hits?: (text: string | undefined) => readonly DictionaryHit[];
  readonly total?: number;
  /** Every search waits for it. */
  slow?: Promise<void>;
  table?: DictionaryTableResponse | undefined;
  readonly differences?: DictionaryDifferencesResponse;
}) {
  const asked: { url: string; body: unknown }[] = [];
  const routes = ({ method, url, body }: ApiRequest): Response | Promise<Response> | undefined => {
    if (!url.startsWith(`/api/v1/knowledge/sources/${ID}`)) return undefined;
    const path = url.replace(`/api/v1/knowledge/sources/${ID}`, "");
    if (path === "") return json(200, options.source ?? source());
    asked.push({ url: path, body });
    if (method === "POST" && path === "/tables/search") {
      const tables = (options.hits ?? (() => []))((body as { text?: string }).text);
      const answer = { tables, total: options.total ?? tables.length, uploadedAt: AT };
      return Promise.resolve(options.slow).then(() => json(200, answer));
    }
    if (path.startsWith("/differences") && options.differences !== undefined)
      return json(200, options.differences);
    if (path.startsWith("/tables/") && options.table !== undefined) return json(200, options.table);
    return apiErrorResponse(404, "not_found");
  };
  return { routes, asked };
}

async function open(
  api: ReturnType<typeof server>,
  options: {
    readonly path?: string;
    readonly role?: "viewer" | "expert";
    readonly mode?: "management" | "keyuser" | "expert";
    readonly visitor?: boolean;
  } = {},
) {
  const app = await renderApp({
    url: `/r/main/e/knowledge/${ID}${options.path ?? ""}`,
    session: session({
      role: options.role ?? "viewer",
      ...(options.visitor === true ? { publicDemo: true } : {}),
    }),
    refs: [...REFS, refInfo("snapshot/alt", "snapshot")],
    preferences: { audience: options.mode ?? "expert" },
    routes: api.routes,
    workspace: { result, files: FILES, commit: "2".repeat(40) },
  });
  await queriesSettled(app.queryClient);
  return app;
}
const MARK = "Aus dem Datenbankschema, hochgeladen am 03.11.2026";

test("the list says what it is, and the search names each table with why it is a hit", async () => {
  const found = [{ name: "KDNR", description: "Nummer des Kunden" }];
  const api = server({
    hits: (text) =>
      text === undefined
        ? [hit("a", "KNA1"), hit("b", "MARA")]
        : text === "kunde"
          ? [hit("a", "KNA1", { match: "words", found })]
          : [],
    total: 2,
  });
  const { user } = await open(api);
  const page = document.body;
  expect(page.textContent).toContain(MARK);
  expect(document.querySelector("[data-origin]")?.textContent).toBe("Aus dem Datenbankschema");
  expect(page.textContent).not.toMatch(/nicht freigegeben/i);
  expect(page.textContent).toContain("Die Liste muss nicht vollständig sein.");
  expect(screen.getByRole("link", { name: "ERPDB.dbo.MARA" }).getAttribute("href")).toBe(
    `/r/main/e/knowledge/${ID}/tables/${key("b")}`,
  );
  const field = screen.getByRole("searchbox");
  await user.click(field);
  await user.paste("kunde");
  await waitFor(() => expect(page.textContent).toContain("In einer Beschreibung"));
  expect(page.textContent).toContain("KDNR – Nummer des Kunden");
  expect(page.textContent).toContain("Noch 1 Tabelle. Suchen Sie genauer");
  // What is typed stands in no address.
  expect(api.asked.every(({ url }) => !url.includes("kunde"))).toBe(true);
  await user.clear(field);
  await user.paste("xyz");
  // Never that the database does not have it.
  await waitFor(() =>
    expect(page.textContent).toContain(
      "„xyz“ steht nicht in der Liste, die am 03.11.2026 hochgeladen wurde.",
    ),
  );
});

test("a table shows its columns as text, and what the open version knows of them", async () => {
  const described: DictionaryTableResponse["described"] = [
    {
      table: "schema:erp_db.kunden",
      found: [{ key: key("a"), ...names, name: "KNA1" }],
      columns: [
        { column: "schema:erp_db.kunden.kdnr", found: ["KDNR"], maps: ["field:kunde.nummer"] },
      ],
    },
  ];
  const api = server({ table: { ...TABLE, described } });
  await open(api, { path: `/tables/${key("a")}` });
  const table = await screen.findByRole("region", { name: "ERPDB.dbo.KNA1" });
  expect(api.asked.map(({ url }) => url)).toEqual([`/tables/${key("a")}?ref=main`]);
  expect(document.body.textContent).toContain(MARK);
  const here = within(table);
  expect(here.getByText("Nummer <b>des</b> Kunden")).toBeDefined();
  expect(table.querySelector("b")).toBeNull();
  const [, first, second] = here.getAllByRole("row");
  expect(first?.textContent).toContain("KDNRvarchar(10)Ja");
  expect(second?.textContent).toBe("LAND1Nicht angegeben");
  expect(here.getByRole("link", { name: "Kundentabelle" }).getAttribute("href")).toBe(
    "/r/main/e/data-sources/schema%3Aerp_db.kunden",
  );
  expect(here.getByRole("link", { name: "Kunde" })).toBeDefined();
  expect(first?.textContent).toContain("Kunde › Kundennummer");
});

test("a table the model has perhaps is named so, and one it does not describe as well", async () => {
  const found = [
    { key: key("a"), ...names, name: "KNA1" },
    { key: key("b"), ...names, name: "kna1" },
  ];
  const described = [{ table: "schema:erp_db.kunden" as const, found, columns: [] }];
  const first = await open(server({ table: { ...TABLE, described } }), {
    path: `/tables/${key("a")}`,
  });
  const card = await screen.findByRole("region", { name: "ERPDB.dbo.KNA1" });
  // Both tables of the list are told, and nobody picks one.
  expect(card.textContent).toContain(
    "Vielleicht im Modell: Kundentabelle. Dazu passen in der Liste auch: ERPDB.dbo.kna1",
  );
  expect(screen.queryByRole("columnheader", { name: "Im Modell" })).toBeNull();
  first.unmount();
  await open(server({ table: { ...TABLE, described: [] } }), { path: `/tables/${key("a")}` });
  await screen.findByText("Diese Version beschreibt die Tabelle nicht.");
});

test("a table that is not in the list any more leads to all of them", async () => {
  await open(server({}), { path: `/tables/${key("c")}` });
  await screen.findByText("Diese Tabelle steht nicht in der hochgeladenen Liste.");
  expect(screen.getByRole("link", { name: "Zu allen Tabellen" }).getAttribute("href")).toBe(
    `/r/main/e/knowledge/${ID}`,
  );
});

test.each([
  ["management", ""],
  ["keyuser", `/tables/${key("a")}`],
] as const)(
  "the mode %s reads one line, also at „%s“, and asks for no table",
  async (mode, path) => {
    const api = server({ table: TABLE });
    await open(api, { mode, path });
    expect(document.body.textContent).toContain("Sie ist im Modus „Expert“ zu sehen");
    expect(document.body.textContent).toContain(MARK);
    expect(screen.queryByRole("searchbox")).toBeNull();
    expect(api.asked).toEqual([]);
  },
);

test("Experts see on request where model and list differ, both values and no judgement", async () => {
  const differences: DictionaryDifferencesResponse = {
    described: 3,
    uploadedAt: AT,
    tables: [
      {
        table: "schema:erp_db.kunden",
        found: [{ key: key("a"), ...names, name: "KNA1" }],
        columns: [
          { column: "schema:erp_db.kunden.name", found: [], maps: [] },
          {
            column: "schema:erp_db.kunden.kdnr",
            found: ["KDNR"],
            maps: [],
            type: { model: "varchar(10)", list: "char(10)" },
            key: { model: false, list: true },
          },
        ],
      },
    ],
  };
  const api = server({ hits: () => [hit("a", "KNA1")], differences });
  const { user } = await open(api, { role: "expert" });
  expect(api.asked.some(({ url }) => url.startsWith("/differences"))).toBe(false);
  await user.click(screen.getByText("Abweichungen zum Modell"));
  const region = screen.getByRole("region", { name: "Abweichungen zum Modell" });
  await waitFor(() =>
    expect(region.textContent).toContain("3 beschriebene Tabellen verglichen, Abweichungen bei 1."),
  );
  expect(region.textContent).toContain("NAME1: Nicht in der hochgeladenen Liste");
  expect(region.textContent).toContain(
    "KDNR: Typ im Modell varchar(10), in der Liste char(10); im Modell kein Schlüssel, in der Liste Schlüssel",
  );
});

test("while a search runs nothing is said of the new text, and the hits of the old one are marked", async () => {
  const options: Parameters<typeof server>[0] = {
    hits: (text) => (text === "xyz" ? [] : [hit("a", "KNA1", { match: "part" })]),
  };
  const { user } = await open(server(options));
  const field = screen.getByRole("searchbox");
  await user.click(field);
  await user.paste("xyz");
  await screen.findByText(/„xyz“ steht nicht in der Liste/);
  let answer = () => {};
  options.slow = new Promise((resolve) => {
    answer = resolve;
  });
  await user.clear(field);
  await user.paste("kunde");
  await waitFor(() => expect(document.body.textContent).not.toContain("steht nicht in der Liste"));
  expect(document.body.textContent).not.toContain("„kunde“");
  answer();
  const list = (await screen.findByRole("link", { name: "ERPDB.dbo.KNA1" })).closest("ul");
  await waitFor(() => expect(list?.getAttribute("aria-busy")).toBe("false"));
  options.slow = new Promise(() => {});
  await user.paste("n");
  await waitFor(() => expect(list?.getAttribute("aria-busy")).toBe("true"));
});

test("one or two letters are only looked for as a whole name, and the page says so", async () => {
  const { user } = await open(server({}));
  await user.click(screen.getByRole("searchbox"));
  await user.paste("KN");
  await screen.findByText(
    /Kein Name in der Liste vom 03.11.2026 lautet genau „KN“\. Ab drei Zeichen/,
  );
});

test("a table the next list does not have any more goes, although it was read before", async () => {
  const options: Parameters<typeof server>[0] = { table: TABLE };
  const { queryClient } = await open(server(options), { path: `/tables/${key("a")}` });
  await screen.findByRole("region", { name: "ERPDB.dbo.KNA1" });
  options.table = undefined;
  await queryClient.invalidateQueries();
  await screen.findByText("Diese Tabelle steht nicht in der hochgeladenen Liste.");
  expect(screen.queryByRole("region", { name: "ERPDB.dbo.KNA1" })).toBeNull();
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Tabellen und Spalten");
});

test("what the list does not say of a key is not taken for a no, and a column that fits twice stays a perhaps", async () => {
  const table: DictionaryTableResponse = {
    ...TABLE,
    columns: [
      { name: "KDNR", type: null, key: null, description: null },
      { name: "kdnr", type: null, key: false, description: null },
    ],
    described: [
      {
        table: "schema:erp_db.kunden",
        found: [{ key: key("a"), ...names, name: "KNA1" }],
        columns: [
          {
            column: "schema:erp_db.kunden.kdnr",
            found: ["KDNR", "kdnr"],
            maps: ["field:kunde.nummer"],
          },
        ],
      },
    ],
  };
  await open(server({ table }), { path: `/tables/${key("a")}` });
  const card = await screen.findByRole("region", { name: "ERPDB.dbo.KNA1" });
  const [, first, second] = within(card).getAllByRole("row");
  expect(first?.textContent).toBe("KDNRNicht angegebenVielleicht: Kunde › Kundennummer");
  expect(second?.textContent).toBe("kdnrNeinVielleicht: Kunde › Kundennummer");
});

const openState = (visible: boolean, status: "complete" | "filling") => ({
  maintenance: {
    ...{ basis: null, aiAnswer: null, failed: null },
    open: {
      ...{ id: STATE, status, reason: null, preparedKind: "person", preparedBy: "Eva Beispiel" },
      ...{ since: AT, changedAt: AT, visible },
    },
  },
});
const PREPARED = "Diese Liste ist vorbereitet und noch nicht in Verwendung.";

test("a prepared list is read by who may look into it, once it is whole", async () => {
  const whole = server({
    source: source({ live: null, ...openState(true, "complete") }),
    hits: () => [hit("a", "KNA1")],
  });
  const first = await open(whole, { role: "expert", path: "?prepared=true" });
  expect(document.body.textContent).toContain(PREPARED);
  expect(document.body.textContent).toContain(MARK);
  expect(whole.asked[0]).toMatchObject({ body: { prepared: true } });
  expect(screen.getByRole("link", { name: "ERPDB.dbo.KNA1" }).getAttribute("href")).toContain(
    "prepared=true",
  );
  first.unmount();
  const half = server({ source: source({ live: null, ...openState(true, "filling") }) });
  await open(half, { role: "expert", path: "?prepared=true" });
  expect(document.body.textContent).toContain("Diese Liste wird noch eingelesen.");
  expect([half.asked, screen.queryByRole("searchbox")]).toEqual([[], null]);
});

test.each([
  ["a reader", "viewer", source()],
  ["an Expert who did not upload it", "expert", source(openState(false, "complete"))],
  ["an Expert, when there is none", "expert", source()],
] as const)("the address of a prepared list tells %s nothing of it", async (_, role, one) => {
  const api = server({ source: one, hits: () => [hit("a", "KNA1")] });
  await open(api, { role, path: "?prepared=true" });
  expect(document.body.textContent).not.toContain(PREPARED);
  expect(screen.queryByRole("searchbox")).toBeNull();
  expect(api.asked).toEqual([]);
});

test("a visitor of the public demo searches by the one route they may call, and is told to type", async () => {
  const facts = { sourceName: "Tabellen", element: "element:erp", lifecycle: null, ai: false };
  const asked: unknown[] = [];
  const api = server({});
  const { user } = await open(
    {
      ...api,
      routes: (request) => {
        if (request.url !== "/api/v1/knowledge/search") return api.routes(request);
        asked.push(request.body);
        const none = { hits: [], more: false };
        const hits = [hit("a", "KNA1"), hit("b", "FREMD")].map((table, index) => ({
          ...{ ...facts, source: index === 0 ? ID : ID.replace(/.$/, "9"), uploadedAt: AT, table },
        }));
        const tables = { hits, more: false };
        return json(200, {
          documents: none,
          pages: none,
          systems: [],
          complete: true,
          by: "words",
          tables,
        });
      },
    },
    { visitor: true },
  );
  expect(document.body.textContent).toContain(MARK);
  expect(document.body.textContent).toContain("Geben Sie eine Tabelle, eine Spalte");
  expect([api.asked, asked]).toEqual([[], []]);
  await user.click(screen.getByRole("searchbox"));
  await user.paste("KNA");
  await screen.findByRole("link", { name: "ERPDB.dbo.KNA1" });
  // What another list of the system has does not stand here.
  expect(screen.queryByText(/FREMD/)).toBeNull();
  expect(screen.getByText("1 Tabelle")).toBeDefined();
  expect(asked).toEqual([
    { queries: ["KNA"], element: "element:erp", layers: ["tables"], limit: 50 },
  ]);
  expect(api.asked).toEqual([]);
});

test("a reader is offered no differences", async () => {
  await open(server({ hits: () => [hit("a", "KNA1")] }));
  expect(screen.queryByText("Abweichungen zum Modell")).toBeNull();
});

test.each([
  ["element:erp", null],
  ["element:lvs", "LVS · Lebenszyklus: Aktiv. "],
  ["element:lvs.scan", "LVS · Scannen · Lebenszyklus: Aktiv. "],
  ["element:weg", "Nicht in dieser Version. "],
] as const)("the list of %s says the lifecycle only where there is one", async (element, words) => {
  await open(server({ source: { ...source(), element } }));
  const about = document.querySelector("[data-dictionary-about]");
  expect(about?.lastElementChild?.textContent).toBe(
    `${words ?? ""}Die Liste muss nicht vollständig sein.`,
  );
});
