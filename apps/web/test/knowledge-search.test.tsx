// The search at the top of „Wissen“ and „Wissen zu Systemen“ elsewhere (#666): the layers in their order, the place in words, and no word in an address.
import type {
  DocumentStatesResponse,
  KnowledgePageHit,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  KnowledgeSource,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { act, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, expect, test, vi } from "vitest";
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

const AT = "2026-11-03T08:00:00.000Z";
const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    `company muster "Muster" {}
system erp "ERP" {
  category erp
  properties {
    lifecycle "active"
  }
  module pps "PPS" { }
}
system mes "MES" { category mes }
document erpguide "ERP im Überblick" {
  kind system_guide
  file "erpguide.md"
  describes erp
}
`,
  ],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES, [documentFileOf("catalog/erpguide.md", "# ERP\n\nText.\n")]);
});

const WIKI = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const OTHER_WIKI = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0003";
const LIST = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const source = (
  id: string,
  kind: "files" | "dictionary",
  language: string | null = null,
): KnowledgeSource => ({
  id,
  element: "element:erp",
  name: kind === "files" ? "Handbuch Einkauf" : "Tabellen",
  ai: false,
  details: {
    ...{ kind, publisher: "vendor", version: null, language, licence: null },
    ...{ rightsHolder: null, responsible: null, ended: false, outdatedMonths: 12 },
    live: {
      ...{ state: WIKI, pages: 3, since: AT, incomplete: false },
      dictionary:
        kind === "files" ? null : { uploadedAt: AT, columns: 9, placeCount: 0, places: [] },
    },
    maintenance: null,
  },
});
const PAGE = "a".repeat(32);
const page = (over: Partial<KnowledgePageHit> = {}): KnowledgePageHit => ({
  ...{ source: WIKI, sourceName: "Handbuch Einkauf", element: "element:erp", lifecycle: null },
  ...{ ai: false, key: PAGE, title: "Bestellungen", version: "7.1", date: "2020-05-01" },
  publisher: "vendor",
  original: { kind: "file", file: "einkauf.pdf", page: 12 },
  ...{ readAt: AT, outdated: true, heading: 3, weak: false },
  path: ["Bestellungen", "Freigabe", "Grenzen"],
  passage: [
    { text: "Die ", found: false },
    { text: "Freigabe", found: true },
    { text: " <b>gilt</b>", found: false },
  ],
  ...over,
});
const NONE = { hits: [], more: false };
const answer = (over: Partial<KnowledgeSearchResponse> = {}): KnowledgeSearchResponse => ({
  ...{ documents: NONE, tables: NONE, pages: NONE, systems: [], complete: true, by: "words" },
  ...over,
});
const DOCUMENT = {
  ...{ document: "document:erpguide", name: "ERP im Überblick", state: "taken-over" },
  ...{ path: ["ERP im Überblick", "Rechte"], heading: 1, weak: false },
  passage: [{ text: "Freigabe im ERP", found: false }],
} as KnowledgeSearchResponse["documents"]["hits"][number];
const TABLE = {
  ...{ source: LIST, sourceName: "Tabellen", element: "element:erp", lifecycle: null, ai: false },
  uploadedAt: AT,
  table: {
    ...{ key: "b".repeat(32), database: null, schema: "dbo", name: "FREIGABE", columns: 4 },
    ...{ match: "table", found: [] },
  },
} as KnowledgeSearchResponse["tables"]["hits"][number];

async function open(
  options: {
    readonly path?: string;
    readonly ref?: string;
    readonly mode?: "keyuser" | "expert";
    readonly sources?: readonly KnowledgeSource[];
    readonly answers?: (request: KnowledgeSearchRequest) => KnowledgeSearchResponse;
    readonly documents?: unknown;
    readonly areasOff?: string[];
    readonly states?: DocumentStatesResponse["documents"];
    /** Answers with an error as long as it says so. */
    readonly fails?: (url: string) => boolean;
  } = {},
) {
  const { ref = "main", sources = [source(WIKI, "files"), source(LIST, "dictionary")] } = options;
  const asked: KnowledgeSearchRequest[] = [];
  /** Requests that only wake the model. */
  const wakes: KnowledgeSearchRequest[] = [];
  const urls: string[] = [];
  const app = await renderApp({
    url: `/r/${encodeURIComponent(ref)}${options.path ?? "/e/element%3Aerp"}`,
    session: session({
      role: "viewer",
      ...(options.areasOff && { areasOff: options.areasOff }),
    }),
    refs: [
      ...REFS,
      refInfo("snapshot/alt", "snapshot"),
      refInfo("demo/main", "demo"),
      refInfo("scenario/soll", "scenario"),
    ],
    preferences: { audience: options.mode ?? "keyuser" },
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes: ({ url, body }: ApiRequest) => {
      urls.push(url);
      if (options.fails?.(url) === true) return apiErrorResponse(503, "service_unavailable");
      if (url.startsWith("/api/v1/knowledge/sources?")) return json(200, { sources });
      if (url.endsWith("/documents/states"))
        return json(200, { commit: "2".repeat(40), documents: options.states ?? [] });
      if (url === "/api/v1/knowledge/search") {
        const request = body as KnowledgeSearchRequest;
        if (request.queries.every((query) => query === "")) {
          wakes.push(request);
          return json(200, answer());
        }
        asked.push(request);
        return json(200, (options.answers ?? (() => answer()))(request));
      }
      if (url.endsWith("/documents/search") && options.documents !== undefined)
        return Promise.resolve(options.documents).then((found) => json(200, found));
      return undefined;
    },
  });
  await queriesSettled(app.queryClient);
  const hasSources = !ref.startsWith("demo/") && options.areasOff === undefined;
  if (options.path !== "/instructions" && options.fails === undefined && hasSources)
    await screen.findByRole("region", { name: "Wissensquellen" });
  const type = async (text: string, name: RegExp | string = "In allem Wissen zu ERP suchen") => {
    await app.user.click(screen.getByRole("searchbox", { name }));
    await app.user.paste(text);
  };
  return { ...app, asked, wakes, urls, type };
}
const section = () => screen.getByRole("region", { name: "Wissen" });
const status = () => section().querySelector("[data-knowledge-results] [role=status]")?.textContent;

test("the hits stand in the order of trust, each with its place in words, and lead to the passage", async () => {
  const { asked, type, urls } = await open({
    mode: "expert",
    answers: ({ element }) =>
      element === undefined
        ? answer({
            systems: [
              { element: "element:erp.pps", hits: 4 },
              { element: "element:mes", hits: 2 },
              { element: "element:weg", hits: 1 },
            ],
          })
        : answer({
            documents: { hits: [DOCUMENT], more: false },
            tables: { hits: [TABLE], more: false },
            pages: { hits: [page()], more: false },
          }),
  });
  await type("freigabe");
  const hit = await screen.findByRole("link", { name: "Bestellungen" });
  const here = within(section());
  expect(
    [...section().querySelectorAll("[data-knowledge-results] h3")]
      .map(({ textContent }) => textContent)
      .slice(0, 3),
  ).toEqual(["Dokumente des Unternehmens", "Tabellen und Spalten", "Wissensquellen"]);
  const shown = hit.closest("li");
  expect(shown?.querySelector("[data-origin]")?.textContent).toBe("Vom Hersteller · Version 7.1");
  expect(
    here.getByRole("link", { name: "dbo.FREIGABE" }).closest("li")?.querySelector("[data-origin]")
      ?.textContent,
  ).toBe("Aus dem Datenbankschema");
  expect(section().textContent).not.toMatch(/nicht freigegeben/i);
  expect(shown?.textContent).toContain(
    "Handbuch Einkauf · Kapitel: Freigabe › Grenzen · einkauf.pdf, Seite 12",
  );
  expect(shown?.textContent).toContain("ERP · Lebenszyklus: Aktiv · Ausgabe 01.05.2020");
  expect(shown?.textContent).toContain("Möglicherweise veraltet.");
  // Text from outside is text.
  expect(shown?.textContent).toContain("Die Freigabe <b>gilt</b>");
  expect(shown?.querySelector("mark")?.textContent).toBe("Freigabe");
  expect(hit.getAttribute("href")).toBe(`/r/main/e/knowledge/${WIKI}/${PAGE}?at=3`);
  expect(here.getByRole("link", { name: "ERP im Überblick" }).getAttribute("href")).toBe(
    "/r/main/e/documents/document%3Aerpguide?at=1",
  );
  expect(here.getByRole("link", { name: "dbo.FREIGABE" })).toBeDefined();
  expect(status()).toBe("3 Treffer.");
  expect(asked[0]).toEqual({
    ...{ queries: ["freigabe"], ref: "main", element: "element:erp", limit: 20 },
    layers: ["documents", "tables", "pages"],
  });
  // Another system, with the same words; not its own module, nor one this version does not have.
  const other = await here.findByRole("link", { name: "MES" });
  expect(other.getAttribute("href")).toBe("/r/main/e/element%3Ames#knowledge");
  expect(section().querySelectorAll("[data-knowledge-elsewhere] a")).toHaveLength(1);
  expect(urls.some((url) => /freigabe/i.test(url))).toBe(false);
  expect(window.location.href).not.toMatch(/freigabe/i);
});

const stateOf = (over: Partial<DocumentStatesResponse["documents"][number]>) => [
  { document: "document:erpguide", state: "approved", changed: false, ...over } as const,
];
const APPLIES = "Gilt in Ihrem Unternehmen";
const BOTH = answer({
  documents: { hits: [DOCUMENT], more: false },
  pages: { hits: [page()], more: false },
});

// Never a person: a list of who approved what is nobody's business here. The guide is IT's.
test("an approved document says beside the hits of others that it applies, and which department approved it", async () => {
  const { type } = await open({ states: stateOf({}), answers: () => BOTH });
  // In the section it stands as well, beside the sources.
  const mark = () => section().querySelector("[data-approval-mark]")?.textContent;
  await waitFor(() => expect(mark()).toBe(`${APPLIES}Freigegeben von der IT`));
  await type("freigabe");
  const own = (await within(section()).findByRole("link", { name: "ERP im Überblick" })).closest(
    "li",
  );
  expect(own?.textContent).toContain(`${APPLIES}Freigegeben von der IT`);
  const vendor = screen.getByRole("link", { name: "Bestellungen" }).closest("li");
  expect(vendor?.textContent).not.toContain(APPLIES);
});

test.each([
  ["only taken over", "main", stateOf({ state: "taken-over" })],
  ["approved for another step", "main", stateOf({ changed: true })],
  ["approved, in an old version", "snapshot/alt", stateOf({})],
  ["approved for the go-live", "scenario/soll", stateOf({})],
] as const)("a document that is %s gets no line about its approval", async (_, ref, states) => {
  const { type, queryClient } = await open({
    ...{ ref, states: [...states], answers: () => BOTH },
    documents: {
      ...{ commit: "2".repeat(40), total: 1, everyWord: true },
      hits: [{ document: DOCUMENT.document, name: [], inName: false, passage: [] }],
    },
  });
  await type("freigabe");
  await within(section()).findByRole("link", { name: "ERP im Überblick" });
  await queriesSettled(queryClient);
  expect(section().querySelector("[data-approval-mark]")).toBeNull();
  // Reads like a flaw beside a vendor's page, and whoever searches can do nothing about it.
  expect(section().textContent).not.toMatch(/Übernommen|nicht freigegeben/);
});

const WEB = { kind: "web", url: "https://wiki.example.com/a" } as const;
test.each([
  ["a file of somebody else", { publisher: "other", version: null }, "Von außerhalb"],
  [
    "a wiki of somebody else",
    { publisher: "other", original: WEB },
    "Aus dem Internet · Version 7.1",
  ],
  ["a file of the company", { publisher: "own", version: "3" }, "Interne Unterlage · Version 3"],
] as const)(
  "%s names its origin, and an unknown version stands in the line below",
  async (_, over, mark) => {
    const { type } = await open({
      answers: () => answer({ pages: { hits: [page(over)], more: false } }),
    });
    await type("freigabe");
    const item = (await screen.findByRole("link", { name: "Bestellungen" })).closest("li");
    expect(item?.querySelector("[data-origin]")?.textContent).toBe(mark);
    expect(item?.textContent?.includes("Version unbekannt")).toBe(!mark.includes("Version"));
  },
);

test("the parts of the section come back with an empty field, and tables are for Experts only", async () => {
  const { asked, type, user } = await open({
    answers: () => answer({ pages: { hits: [page()], more: true } }),
  });
  const list = screen.getByRole("region", { name: "Wissensquellen" });
  await type("freigabe");
  await screen.findByRole("link", { name: "Bestellungen" });
  expect(list.closest("[hidden]")).not.toBeNull();
  expect(status()).toContain("Ein weiteres Wort grenzt die Suche ein.");
  expect(asked[0]?.layers).toEqual(["documents", "pages"]);
  await user.clear(screen.getByRole("searchbox"));
  await waitFor(() => expect(list.closest("[hidden]")).toBeNull());
});

test("nothing found says what helps and offers the report; while the index is made it says that instead", async () => {
  let complete = false;
  const { type, queryClient } = await open({
    sources: [source(WIKI, "files", "en")],
    answers: () => answer({ complete }),
  });
  await type("freigabe");
  await waitFor(() => expect(status()).toContain("Die Suche wird noch vorbereitet."));
  expect(section().textContent).not.toContain("wurde hier nichts gefunden");
  complete = true;
  await queryClient.refetchQueries({ queryKey: ["knowledge-sources", "search"] });
  await waitFor(() => expect(status()).toBe("Zu „freigabe“ wurde hier nichts gefunden."));
  expect(section().textContent).toContain("in anderer Sprache: Englisch.");
  expect(within(section()).getByRole("button", { name: "Stimmt nicht oder fehlt?" })).toBeDefined();
});

test("in a snapshot the documents are those of the snapshot", async () => {
  const { asked, type } = await open({
    ref: "snapshot/alt",
    documents: {
      commit: "2".repeat(40),
      hits: [
        {
          document: "document:erpguide",
          name: [{ text: "ERP im Überblick", found: false }],
          inName: false,
          passage: [{ text: "Damals galt", found: false }],
        },
      ],
      total: 1,
      everyWord: true,
    },
    // One of `main` is never asked for; if it came it would not be shown.
    answers: () => answer({ documents: { hits: [DOCUMENT], more: false } }),
  });
  await type("freigabe");
  await waitFor(() => expect(status()).toBe("1 Treffer."));
  expect(section().textContent).toContain("Damals galt");
  expect(section().textContent).not.toContain("Freigabe im ERP");
  expect(asked[0]).toMatchObject({ ref: "snapshot/alt", layers: ["pages"] });
});

test("without a text, a page or a table there is no field", async () => {
  await open({ path: "/e/element%3Ames", sources: [source(LIST, "dictionary")] });
  expect(section()).toBeDefined();
  expect(screen.queryByRole("searchbox", { name: /Wissen zu MES/ })).toBeNull();
});

test("„Anleitungen“ names the systems first, and the way there brings the words along", async () => {
  const { asked, type, user } = await open({
    path: "/instructions",
    answers: ({ element }) =>
      answer({
        pages: {
          hits: [page(), page({ element: "element:weg", key: "c".repeat(32), title: "Fremd" })],
          more: false,
        },
        systems: element === undefined ? [{ element: "element:erp", hits: 2 }] : [],
      }),
  });
  expect(screen.queryByRole("region", { name: "Wissen zu Systemen" })).toBeNull();
  await type("freigabe", /./);
  const group = await screen.findByRole("region", { name: "Wissen zu Systemen" });
  expect(asked[0]).toEqual({ queries: ["freigabe"], ref: "main", layers: ["pages"], limit: 8 });
  expect(within(group).queryByText("Fremd")).toBeNull();
  await user.click(within(group).getByRole("link", { name: "ERP" }));
  const field = await screen.findByRole("searchbox", { name: "In allem Wissen zu ERP suchen" });
  expect((field as HTMLInputElement).value).toBe("freigabe");
  expect(window.location.href).not.toMatch(/freigabe/i);
});

const NOTHING = "wurde hier nichts gefunden";

test("sources that could not be loaded are a failure to try again, never nothing", async () => {
  let fails = true;
  const { type, user } = await open({
    fails: (url) => fails && url.startsWith("/api/v1/knowledge/sources?"),
    answers: ({ layers }) =>
      answer({ pages: { hits: layers?.includes("pages") === true ? [page()] : [], more: false } }),
  });
  await type("freigabe");
  await waitFor(() => expect(status()).toBe("Die Suche hat nicht geklappt."));
  expect(section().textContent).not.toContain(NOTHING);
  fails = false;
  await user.click(within(section()).getByRole("button", { name: "Erneut versuchen" }));
  await screen.findByRole("link", { name: "Bestellungen" });
});

test("trying again asks for the documents of a snapshot too, and for nothing without a layer", async () => {
  let fails = true;
  const { asked, type, user } = await open({
    ref: "snapshot/alt",
    sources: [],
    documents: { commit: "2".repeat(40), hits: [], total: 0, everyWord: true },
    fails: (url) => fails && url.endsWith("/documents/search"),
  });
  await type("freigabe");
  await waitFor(() => expect(status()).toBe("Die Suche hat nicht geklappt."));
  fails = false;
  await user.click(within(section()).getByRole("button", { name: "Erneut versuchen" }));
  await waitFor(() => expect(status()).toContain(NOTHING));
  expect(asked.filter(({ layers }) => layers?.length === 0)).toEqual([]);
  expect(within(section()).queryByRole("button", { name: "Stimmt nicht oder fehlt?" })).toBeNull();
});

test("the demo company asks nothing of the install's sources", async () => {
  const { asked, type, wakes } = await open({
    ref: "demo/main",
    sources: [],
    documents: { commit: "2".repeat(40), hits: [], total: 0, everyWord: true },
  });
  await type("freigabe");
  await waitFor(() => expect(status()).toContain(NOTHING));
  expect([asked, wakes]).toEqual([[], []]);
});

test("many hits of one group do not push the next one away", async () => {
  const hits = "1234567"
    .split("")
    .map((one) => page({ key: one.repeat(32), title: `Seite ${one}` }));
  const { type, user } = await open({ answers: () => answer({ pages: { hits, more: false } }) });
  await type("freigabe");
  await screen.findByRole("link", { name: "Seite 1" });
  expect(screen.queryByRole("link", { name: "Seite 6" })).toBeNull();
  await user.click(within(section()).getByRole("button", { name: /^2 weitere Treffer zeigen/ }));
  expect(screen.getByRole("link", { name: "Seite 7" })).toBeDefined();
  await user.click(within(section()).getByRole("button", { name: /^Weniger zeigen/ }));
  expect(screen.queryByRole("link", { name: "Seite 7" })).toBeNull();
});

test("a hit leads to its heading, by its words where the page draws one more, and so does another one to the same page", async () => {
  const seen: (string | null)[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    seen.push(this.textContent);
  });
  // The server does not count the bare `#`, the page draws it.
  const text = `# Bestellungen\n\n#\n\n## Freigabe\n\nText.\n\n### [Grenzen](page:${PAGE}) *neu*\n\nMehr.\n\n## Ende\n\nSchluss.`;
  const { router } = await renderApp({
    url: `/r/main/e/knowledge/${WIKI}/${PAGE}?at=3`,
    session: session({ role: "viewer" }),
    refs: REFS,
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes: ({ url }: ApiRequest) => {
      const path = url.replace(`/api/v1/knowledge/sources/${WIKI}`, "");
      if (path === "") return json(200, source(WIKI, "files"));
      if (path.startsWith("/tree")) return json(200, { pages: [], next: null });
      if (path.startsWith(`/pages/${PAGE}`))
        return json(200, {
          ...{ key: PAGE, title: "Bestellungen", above: [], children: 0, text, pictures: [] },
          ...{ links: [], lost: [], unread: null, version: null, date: null, readAt: AT },
          ...{ outdated: false, original: { kind: "file", file: "einkauf.pdf" } },
          ...{ author: null, licence: null, rightsHolder: null },
        });
      return undefined;
    },
  });
  const limits = await screen.findByRole("heading", { name: "Grenzen neu" });
  await waitFor(() => expect(document.activeElement).toBe(limits));
  vi.spyOn(window, "scrollY", "get").mockReturnValue(400);
  const go = (at: number) =>
    act(() =>
      router.navigate({
        to: "/r/$ref/e/knowledge/$source/$page",
        params: { ref: "main", source: WIKI, page: PAGE },
        search: { at },
      }),
    );
  await go(4);
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ende" })),
  );
  await go(3);
  await waitFor(() => expect(seen).toEqual(["Grenzen neu", "Ende", "Grenzen neu"]));
});

test("the palette lists the systems, then the pages, below everything found in the browser", async () => {
  const { user, asked } = await open({
    path: "/instructions",
    answers: () =>
      answer({
        pages: { hits: [page()], more: false },
        systems: [{ element: "element:erp", hits: 2 }],
      }),
  });
  await user.keyboard("{Control>}k{/Control}");
  await user.click(await screen.findByRole("combobox"));
  await user.paste("freigabe");
  const group = await screen.findByRole("group", { name: "Wissen zu Systemen" });
  const items = within(group).getAllByRole("option");
  expect(items).toHaveLength(2);
  expect(items[0]?.textContent).toBe("Wissen zu ERP");
  expect(items[1]?.textContent).toContain("Vom Hersteller · Version 7.1 · ERP · Handbuch");
  expect(asked[0]).toEqual({ queries: ["freigabe"], ref: "main", layers: ["pages"], limit: 20 });
  await user.click(items[0] as HTMLElement);
  const field = await screen.findByRole("searchbox", { name: "In allem Wissen zu ERP suchen" });
  expect((field as HTMLInputElement).value).toBe("freigabe");
});

test("what the palette has shown does not move: the knowledge waits for the documents", async () => {
  let release = () => {};
  const waits = new Promise<void>((resolve) => {
    release = resolve;
  });
  const { user, asked } = await open({
    path: "/instructions",
    answers: () => answer({ systems: [{ element: "element:erp", hits: 2 }] }),
    documents: waits.then(() => ({
      ...{ commit: "2".repeat(40), total: 1, everyWord: true },
      hits: [
        {
          ...{ document: "document:erpguide", inName: false },
          name: [{ text: "ERP im Überblick", found: false }],
          passage: [{ text: "Freigabe", found: true }],
        },
      ],
    })),
  });
  await user.keyboard("{Control>}k{/Control}");
  await user.click(await screen.findByRole("combobox"));
  await user.paste("freigabe");
  await waitFor(() => expect(asked).toHaveLength(1));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(screen.queryByRole("group", { name: "Wissen zu Systemen" })).toBeNull();
  release();
  await screen.findByRole("group", { name: "Wissen zu Systemen" });
  const names = screen.getAllByRole("option").map(({ textContent }) => textContent);
  expect(names.at(-2)).toContain("ERP im Überblick");
  expect(names.at(-1)).toBe("Wissen zu ERP");
});

test("a dialog of the section stays with what was typed when the field appears", async () => {
  const live = source(WIKI, "files");
  const details = live.details as NonNullable<KnowledgeSource["details"]>;
  let sources: readonly KnowledgeSource[] = [
    { ...live, element: "element:mes", details: { ...details, live: null } },
  ];
  const { user, queryClient } = await renderApp({
    url: "/r/main/e/element%3Ames",
    session: session({ role: "expert" }),
    refs: REFS,
    preferences: { audience: "expert" },
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes: ({ url }: ApiRequest) =>
      url.startsWith("/api/v1/knowledge/sources?")
        ? json(200, { sources, container: true })
        : undefined,
  });
  await user.click(await screen.findByRole("button", { name: "Wissensquelle anlegen" }));
  const name = within(await screen.findByRole("dialog")).getByRole("textbox", { name: /^Name/ });
  await user.click(name);
  await user.paste("Mein Handbuch");
  sources = [{ ...live, element: "element:mes" }];
  await act(() => queryClient.refetchQueries({ queryKey: ["knowledge-sources", "list"] }));
  await waitFor(() =>
    expect(document.querySelector('[data-knowledge-section] input[type="search"]')).not.toBeNull(),
  );
  expect(document.body.contains(name)).toBe(true);
  expect((name as HTMLInputElement).value).toBe("Mein Handbuch");
});

const PILOT = new Map([
  ...FILES,
  ["catalog/pilot.c4v", 'system pilot "Pilot-MES" {\n  category mes\n}\n'] as const,
]);

test.each([
  ["scenario/soll", PILOT, ["Anlauf"]],
  ["main", FILES, ["Bestellungen"]],
] as const)(
  "on %s a manual of a system only in the scenario is found only where the system is",
  async (ref, files, titles) => {
    const inScenario = await compile(files, [documentFileOf("catalog/erpguide.md", "# ERP\n")]);
    const others = "123456789"
      .split("")
      .map((one) =>
        page({ element: "element:pilot", key: one.repeat(32), title: "Anlauf", lifecycle: null }),
      );
    const { user } = await renderApp({
      url: `/r/${encodeURIComponent(ref)}/instructions`,
      session: session({ role: "viewer" }),
      refs: [...REFS, refInfo("scenario/soll", "scenario")],
      preferences: { audience: "keyuser" },
      workspace: { result: inScenario, files, commit: "3".repeat(40) },
      routes: ({ url }: ApiRequest) =>
        url === "/api/v1/knowledge/search"
          ? json(200, answer({ pages: { hits: [...others, page()], more: true } }))
          : undefined,
    });
    await user.click(await screen.findByRole("searchbox"));
    await user.paste("freigabe");
    const group = await screen.findByRole("region", { name: "Wissen zu Systemen" });
    const links = within(group).getAllByRole("link");
    expect([...new Set(links.map(({ textContent }) => textContent))]).toEqual(titles);
    expect(links).toHaveLength(ref === "main" ? 1 : 8);
  },
);

const LOOSE = "Passt vielleicht nur lose";

test("a hit that fits only loosely stays in its place and says so", async () => {
  const loose = page({ key: "c".repeat(32), title: "Quantity contract", weak: true });
  const { type, user, wakes } = await open({
    answers: () => answer({ by: "meaning", pages: { hits: [loose, page()], more: true } }),
  });
  expect(wakes).toEqual([]);
  await type("freigabe");
  await screen.findByRole("link", { name: "Bestellungen" });
  // Another word narrows nothing when the meaning is compared.
  expect(status()).toBe("Die besten 2 Treffer.");
  const hits = [...section().querySelectorAll("[data-knowledge-hit]")];
  expect(hits.map((one) => one.querySelector("a")?.textContent)).toEqual([
    "Quantity contract",
    "Bestellungen",
  ]);
  expect(hits.map((one) => one.textContent?.includes(LOOSE))).toEqual([true, false]);
  // The field woke the model once, with nothing to look for, however often somebody comes back to it.
  await user.click(document.body);
  await user.click(screen.getByRole("searchbox"));
  expect(wakes).toEqual([{ queries: [""], limit: 1 }]);
});

test("when all fit only loosely, there may be nothing, and they are shown all the same", async () => {
  const { type, asked } = await open({
    sources: [source(WIKI, "files", "en")],
    answers: () =>
      answer({
        by: "meaning",
        documents: { hits: [{ ...DOCUMENT, weak: true }], more: true },
        pages: { hits: [page({ weak: true })], more: true },
      }),
  });
  await type("zahnrad");
  await waitFor(() => expect(status()).toContain("Vielleicht steht dazu nichts hier."));
  expect(section().textContent).not.toContain(NOTHING);
  expect(screen.getByRole("link", { name: "Bestellungen" })).toBeDefined();
  expect(screen.getByRole("link", { name: "ERP im Überblick" })).toBeDefined();
  expect(within(section()).getByRole("button", { name: "Stimmt nicht oder fehlt?" })).toBeDefined();
  expect(section().textContent).not.toContain("in anderer Sprache");
  // Once inside the system, once over everything; never again by itself.
  expect(asked).toHaveLength(2);
});

test("„Anleitungen“ shows loose hits with their mark, the palette only for a question", async () => {
  const { type, user } = await open({
    path: "/instructions",
    answers: () => answer({ by: "meaning", pages: { hits: [page({ weak: true })], more: true } }),
  });
  await type("zahnrad", /./);
  const group = await screen.findByRole("region", { name: "Wissen zu Systemen" });
  expect(group.textContent).toContain(LOOSE);
  expect(group.textContent).toContain("Vielleicht steht dazu nichts hier.");
  await user.keyboard("{Control>}k{/Control}");
  const field = await screen.findByRole("combobox");
  await user.click(field);
  await user.paste("zahnrad");
  await screen.findByText("Keine Treffer");
  await user.clear(field);
  await user.paste("wer prüft das zahnrad");
  const found = await screen.findByRole("group", { name: "Wissen zu Systemen" });
  // In front, since the line is cut at its end.
  expect(within(found).getByText(new RegExp(`^${LOOSE} · Vom Hersteller`))).toBeDefined();
});

test("nothing by meaning means that it did not look everywhere: another language is named", async () => {
  const { type } = await open({
    sources: [source(WIKI, "files", "en")],
    answers: () => answer({ by: "meaning" }),
  });
  await type("zahnrad");
  await waitFor(() => expect(status()).toContain(NOTHING));
  expect(section().textContent).toContain("in anderer Sprache: Englisch.");
});

const OTHER = "in anderer Sprache";
const GERMAN_AND_ENGLISH = [source(WIKI, "files", "de"), source(OTHER_WIKI, "files", "en")];

test("hits by words name the languages that have none", async () => {
  const { type } = await open({
    sources: GERMAN_AND_ENGLISH,
    answers: () => answer({ pages: { hits: [page()], more: false } }),
  });
  await type("freigabe");
  await screen.findByRole("link", { name: "Bestellungen" });
  expect(section().textContent).toContain(`${OTHER}: Englisch.`);
});

test.each([
  ["by meaning", answer({ by: "meaning", pages: { hits: [page()], more: false } })],
  [
    "with a page in that language",
    answer({
      pages: { hits: [page(), page({ source: OTHER_WIKI, key: "c".repeat(32) })], more: false },
    }),
  ],
])("hits %s name no other language", async (_, found) => {
  const { type } = await open({ sources: GERMAN_AND_ENGLISH, answers: () => found });
  await type("freigabe");
  await screen.findAllByRole("link", { name: "Bestellungen" });
  expect(section().textContent).not.toContain(OTHER);
});

const LATE = "Diesmal wurde nur nach Wörtern gesucht, nicht nach Sinn.";
const wordsOnly = () => section().querySelector("[data-words-only]");

test("where the search by meaning was not in time the page says so, and asks again on request", async () => {
  const pages = { hits: [page()], more: false };
  let isLate = true;
  const { type, user, asked } = await open({
    sources: GERMAN_AND_ENGLISH,
    answers: () => answer(isLate ? { pages, withoutMeaning: "late" } : { pages, by: "meaning" }),
  });
  await type("freigabe");
  const again = await screen.findByRole("button", { name: "Noch einmal suchen" });
  expect(wordsOnly()?.textContent).toContain(LATE);
  // To ask again helps more than a word in another language.
  expect(section().textContent).not.toContain(OTHER);
  isLate = false;
  const before = asked.length;
  await user.click(again);
  await waitFor(() => expect(wordsOnly()).toBeNull());
  // The hits and the other systems below them.
  expect(asked.length).toBe(before + 2);
  expect(screen.getByRole("link", { name: "Bestellungen" })).toBeTruthy();
  // Whoever uses the keyboard is still there.
  expect(document.activeElement?.getAttribute("aria-live")).toBe("polite");
});

test("while a file is read nobody is sent to ask again, and the tip with the language stays", async () => {
  const { type } = await open({
    sources: GERMAN_AND_ENGLISH,
    answers: () => answer({ withoutMeaning: "busy" }),
  });
  await type("freigabe");
  await waitFor(() => expect(wordsOnly()?.textContent).toMatch(/gerade eine Datei eingelesen/));
  expect(screen.queryByRole("button", { name: "Noch einmal suchen" })).toBeNull();
  expect(section().textContent).toContain(OTHER);
});

test("nothing is said of it while the index is made", async () => {
  const { type } = await open({
    answers: () => answer({ complete: false, withoutMeaning: "late" }),
  });
  await type("freigabe");
  await waitFor(() => expect(status()).toContain("vorbereitet"));
  expect(wordsOnly()).toBeNull();
});

test("„Anleitungen“ says it also when no page about a system was found", async () => {
  const { type } = await open({
    path: "/instructions",
    documents: { hits: [], total: 0, everyWord: true },
    answers: () => answer({ withoutMeaning: "late" }),
  });
  expect(document.querySelector("p[aria-live]")).toBeNull();
  await type("freigabe", /./);
  // The page has one status, the number of documents.
  expect((await screen.findByText(LATE, { exact: false })).getAttribute("aria-live")).toBe(
    "polite",
  );
  expect(screen.getAllByRole("status")).toHaveLength(1);
});

test("while the index is made, loose hits are no reason to say that there may be nothing", async () => {
  const { type } = await open({
    answers: () =>
      answer({
        by: "meaning",
        complete: false,
        pages: { hits: [page({ weak: true })], more: false },
      }),
  });
  await type("zahnrad");
  await waitFor(() => expect(status()).toContain("Die Suche wird noch vorbereitet."));
  expect(status()).not.toContain("Vielleicht");
  expect(within(section()).queryByRole("button", { name: "Stimmt nicht oder fehlt?" })).toBeNull();
});

test("an answer by words is not asked for again by itself", async () => {
  const { type, asked } = await open({
    answers: () => answer({ pages: { hits: [page()], more: false } }),
  });
  // Before the first search, so that every timer of its answer is one of these.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    await type("freigabe");
    await screen.findByRole("link", { name: "Bestellungen" });
    await waitFor(() => expect(asked).toHaveLength(2));
    await act(() => vi.advanceTimersByTimeAsync(30_000));
    expect(asked).toHaveLength(2);
  } finally {
    vi.useRealTimers();
  }
});

test("with „Wissen zu Systemen“ off the search of a system goes over the company's own documents alone", async () => {
  const { asked, type } = await open({ areasOff: ["knowledge"] });
  await type("freigabe");
  await waitFor(() => expect(asked.length).toBeGreaterThan(0));
  // The route that knows them is asked as before, for this layer only, and never for other systems.
  for (const { layers } of asked) expect(layers).toEqual(["documents"]);
  expect(section().querySelector("[data-knowledge-elsewhere]")).toBeNull();
});

test("„Anleitungen“ then asks nothing about systems, and wakes no model", async () => {
  const list = await open({ path: "/instructions", areasOff: ["knowledge"] });
  await list.type("freigabe", /./);
  await waitFor(() =>
    expect(list.urls.some((url) => url.endsWith("/documents/search"))).toBe(true),
  );
  expect([list.asked, list.wakes]).toEqual([[], []]);
  expect(screen.queryByRole("region", { name: "Wissen zu Systemen" })).toBeNull();
});

test("a module without a lifecycle has that of its system, and a system without one says nothing of it", async () => {
  const hits = [
    page({ element: "element:erp.pps" }),
    page({ element: "element:mes", key: "d".repeat(32), title: "Terminal" }),
  ];
  const { type } = await open({
    path: "/instructions",
    answers: () => answer({ pages: { hits, more: false } }),
  });
  await type("freigabe", /./);
  const group = await screen.findByRole("region", { name: "Wissen zu Systemen" });
  const text = (title: string) =>
    within(group).getByRole("link", { name: title }).closest("li")?.textContent;
  expect(text("Bestellungen")).toContain("ERP · PPS · Lebenszyklus: Aktiv · Ausgabe 01.05.2020");
  expect(text("Terminal")).toContain("MES · Ausgabe 01.05.2020");
});
