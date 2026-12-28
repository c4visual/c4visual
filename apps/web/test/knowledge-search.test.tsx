// The search at the top of „Wissen“ and „Wissen zu Systemen“ elsewhere (#666): the layers in their order, the place in words, and no word in an address.
import type {
  KnowledgePageHit,
  KnowledgeSearchRequest,
  KnowledgeSearchResponse,
  KnowledgeSource,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { documentFileOf } from "@c4visual/model";
import { screen, waitFor, within } from "@testing-library/react";
import { beforeAll, expect, test, vi } from "vitest";
import { type ApiRequest, json, REFS, refInfo, renderApp, session } from "./helpers";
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
  original: { kind: "file", file: "einkauf.pdf", page: 12 },
  ...{ readAt: AT, outdated: true, heading: 3 },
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
  ...{ documents: NONE, tables: NONE, pages: NONE, systems: [], complete: true },
  ...over,
});
const DOCUMENT = {
  ...{ document: "document:erpguide", name: "ERP im Überblick", state: "taken-over" },
  ...{ path: ["ERP im Überblick", "Rechte"], heading: 1 },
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
  } = {},
) {
  const { ref = "main", sources = [source(WIKI, "files"), source(LIST, "dictionary")] } = options;
  const asked: KnowledgeSearchRequest[] = [];
  const urls: string[] = [];
  const app = await renderApp({
    url: `/r/${encodeURIComponent(ref)}${options.path ?? "/e/element%3Aerp"}`,
    session: session({ role: "viewer" }),
    refs: [...REFS, refInfo("snapshot/alt", "snapshot")],
    preferences: { audience: options.mode ?? "keyuser" },
    workspace: { result, files: FILES, commit: "2".repeat(40) },
    routes: ({ url, body }: ApiRequest) => {
      urls.push(url);
      if (url.startsWith("/api/v1/knowledge/sources?")) return json(200, { sources });
      if (url === "/api/v1/knowledge/search") {
        const request = body as KnowledgeSearchRequest;
        asked.push(request);
        return json(200, (options.answers ?? (() => answer()))(request));
      }
      if (url.endsWith("/documents/search") && options.documents !== undefined)
        return json(200, options.documents);
      return undefined;
    },
  });
  await queriesSettled(app.queryClient);
  if (options.path !== "/instructions")
    await screen.findByRole("region", { name: "Wissensquellen" });
  const type = async (text: string, name: RegExp | string = "In allem Wissen zu ERP suchen") => {
    await app.user.click(screen.getByRole("searchbox", { name }));
    await app.user.paste(text);
  };
  return { ...app, asked, urls, type };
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
  expect(shown?.textContent).toContain("Nicht freigegeben");
  expect(shown?.textContent).toContain(
    "Handbuch Einkauf · Kapitel: Freigabe › Grenzen · einkauf.pdf, Seite 12",
  );
  expect(shown?.textContent).toContain(
    "ERP · Lebenszyklus: Aktiv · Version 7.1 · Ausgabe 01.05.2020",
  );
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
    ...{ queries: ["freigabe"], element: "element:erp", limit: 20 },
    layers: ["documents", "tables", "pages"],
  });
  // Another system, with the same words; not its own module, nor one this version does not have.
  const other = await here.findByRole("link", { name: "MES" });
  expect(other.getAttribute("href")).toBe("/r/main/e/element%3Ames#knowledge");
  expect(section().querySelectorAll("[data-knowledge-elsewhere] a")).toHaveLength(1);
  expect(urls.some((url) => /freigabe/i.test(url))).toBe(false);
  expect(window.location.href).not.toMatch(/freigabe/i);
});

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

test("in a snapshot the documents are those of the snapshot, and nobody reports about it", async () => {
  const { asked, type } = await open({
    ref: "snapshot/alt",
    documents: { commit: "2".repeat(40), hits: [], total: 0, everyWord: true },
    // One of `main` is never asked for; if it came it would not be shown.
    answers: () => answer({ documents: { hits: [DOCUMENT], more: false } }),
  });
  await type("freigabe");
  await waitFor(() => expect(status()).toBe("Zu „freigabe“ wurde hier nichts gefunden."));
  expect(asked[0]?.layers).toEqual(["pages"]);
  expect(within(section()).queryByRole("button", { name: "Stimmt nicht oder fehlt?" })).toBeNull();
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
  expect(asked[0]).toEqual({ queries: ["freigabe"], layers: ["pages"], limit: 8 });
  expect(within(group).queryByText("Fremd")).toBeNull();
  await user.click(within(group).getByRole("link", { name: "ERP" }));
  const field = await screen.findByRole("searchbox", { name: "In allem Wissen zu ERP suchen" });
  expect((field as HTMLInputElement).value).toBe("freigabe");
  expect(window.location.href).not.toMatch(/freigabe/i);
});

test("a hit opens its page at the heading of the passage", async () => {
  const seen: (string | null)[] = [];
  vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (this: Element) {
    seen.push(this.textContent);
  });
  const text =
    "# Bestellungen\n\n- # in einer Liste\n\n## Freigabe\n\nText.\n\n### Grenzen\n\nMehr.";
  await renderApp({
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
  const heading = await screen.findByRole("heading", { name: "Grenzen" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(seen).toEqual(["Grenzen"]);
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
  expect(items[1]?.textContent).toContain("Nicht freigegeben · ERP · Handbuch Einkauf");
  expect(asked[0]).toEqual({ queries: ["freigabe"], layers: ["pages"], limit: 4 });
  await user.click(items[0] as HTMLElement);
  const field = await screen.findByRole("searchbox", { name: "In allem Wissen zu ERP suchen" });
  expect((field as HTMLInputElement).value).toBe("freigabe");
});
