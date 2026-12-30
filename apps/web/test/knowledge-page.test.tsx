// Reading a knowledge source in the app (#666, ADR-0053 §7): its tree, one page, what every page says about itself, and taking one out for good.
import type {
  KnowledgeFile,
  KnowledgeFilesResponse,
  KnowledgePage,
  KnowledgePageInUse,
  KnowledgeSiteResponse,
  KnowledgeSource,
  KnowledgeTreePage,
} from "@c4visual/api-contract";
import { type CompileResult, compile } from "@c4visual/engine";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { beforeAll, describe, expect, test } from "vitest";
import {
  knowledgeFilesQuery,
  knowledgeSourceQuery,
} from "../src/features/knowledge/knowledge-data";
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

const COMMIT = "2".repeat(40);
const ID = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0001";
const STATE = "0b0c7a52-6b8e-4c0e-9d3f-2f1f5a5a0002";
const AT = "2026-11-03T08:00:00.000Z";
const API = `/api/v1/knowledge/sources/${ID}`;
const HOME = `/r/main/e/knowledge/${ID}`;
const key = (digit: string) => digit.repeat(32);
const at = (digit: string, ref = "main") =>
  `/r/${encodeURIComponent(ref)}/e/knowledge/${ID}/${key(digit)}`;

const FILES = new Map([
  ["c4visual.json", '{ "dslVersion": "0" }\n'],
  [
    "catalog/catalog.c4v",
    'company muster "Muster" {}\nsystem erp "ERP" {\n  category erp\n  properties {\n    lifecycle "phase_out"\n  }\n  module einkauf "Einkauf" {\n    properties {\n      lifecycle "end_of_life"\n    }\n  }\n  module lager "Lager" {}\n}\n',
  ],
]);
let result: CompileResult;
beforeAll(async () => {
  result = await compile(FILES);
});

type Details = NonNullable<KnowledgeSource["details"]>;

const source = (over: Partial<Details> = {}, element = "element:erp"): KnowledgeSource => ({
  id: ID,
  element: element as KnowledgeSource["element"],
  name: "Hersteller-Wiki",
  ai: false,
  details: {
    kind: "wiki",
    publisher: "vendor",
    version: "24",
    language: "en",
    licence: "CC BY 4.0",
    rightsHolder: "Beispiel AG",
    responsible: null,
    ended: false,
    outdatedMonths: 12,
    live: { state: STATE, pages: 5, since: AT, incomplete: false, dictionary: null },
    maintenance: null,
    ...over,
  },
});

const page = (digit: string, over: Partial<KnowledgePage> = {}): KnowledgePage => ({
  key: key(digit),
  title: `Page ${digit}`,
  text: `Text of ${digit}`,
  unread: null,
  above: [],
  children: 0,
  original: { kind: "web", url: `https://wiki.example.com/${digit}` },
  version: null,
  date: null,
  readAt: AT,
  outdated: false,
  lost: [],
  links: [],
  pictures: [],
  ...over,
});

const row = (digit: string, children = 0): KnowledgeTreePage => ({
  key: key(digit),
  title: `Page ${digit}`,
  children,
});

/** The server's part. `levels`: the pages below a page (`top`), each part of a level its own list. */
function server(options: {
  readonly source?: KnowledgeSource | undefined;
  readonly pages?: readonly KnowledgePage[];
  /** What a prepared state is told from: its files, or the site it comes from. */
  readonly files?: () => KnowledgeFilesResponse;
  readonly site?: () => KnowledgeSiteResponse;
  readonly levels?: Readonly<Record<string, readonly (readonly KnowledgeTreePage[])[]>>;
  /** What a page of the prepared state is compared with: the answer, and the page in use. */
  readonly inUse?: { readonly links?: KnowledgePageInUse["links"]; readonly page: KnowledgePage };
}) {
  let pages = options.pages ?? [page("a")];
  const given = "source" in options ? options.source : source();
  const now = { source: given };
  const levels = options.levels ?? { top: [[row("a")]] };
  const asked: string[] = [];
  /** While set, the tree waits for it: a slow answer after a page is gone. */
  const slow: { tree?: Promise<void> } = {};
  const failing = new Set<string>();
  const routes = async ({ method, url }: ApiRequest): Promise<Response | undefined> => {
    if (!url.startsWith(API)) return undefined;
    asked.push(`${method} ${url.replace(API, "")}`);
    const { pathname, searchParams } = new URL(url, "http://localhost");
    const path = pathname.replace(API, "");
    if (failing.delete(`${method} ${path}`)) return apiErrorResponse(400, "bad_request");
    if (path === "")
      return now.source === undefined ? apiErrorResponse(404, "not_found") : json(200, now.source);
    if (path === "/files" && options.files !== undefined) return json(200, options.files());
    if (path === "/site" && options.site !== undefined) return json(200, options.site());
    if (path === "/pages") {
      await slow.tree;
      const parts = levels[searchParams.get("parent")?.[0] ?? "top"] ?? [[]];
      const part = Number(searchParams.get("after") ?? 0);
      const next = part + 1 < parts.length ? String(part + 1) : null;
      return json(200, { pages: parts[part] ?? [], next });
    }
    if (path.endsWith("/in-use")) {
      const { links = [], page: old } = options.inUse ?? {};
      return json(200, { before: old?.key ?? null, links });
    }
    if (options.inUse !== undefined && path === `/pages/${options.inUse.page.key}`)
      if (!searchParams.has("prepared")) return json(200, options.inUse.page);
    const found = pages.find((some) => path === `/pages/${some.key}`);
    if (found === undefined) return apiErrorResponse(404, "not_found");
    if (method === "GET") return json(200, found);
    pages = pages.filter((some) => some !== found);
    return new Response(null, { status: 204 });
  };
  const take = (digit: string) => {
    pages = pages.filter((some) => some.key !== key(digit));
  };
  return { routes, asked, failing, slow, take, now };
}

async function open(
  api: ReturnType<typeof server>,
  url = at("a"),
  who: Parameters<typeof renderApp>[0] = {},
) {
  const app = await renderApp({
    url,
    session: session({ role: "viewer" }),
    refs: [...REFS, refInfo("snapshot/alt", "snapshot"), refInfo("demo/main", "demo")],
    routes: api.routes,
    workspace: { result, files: FILES, commit: COMMIT },
    ...who,
  });
  await queriesSettled(app.queryClient);
  return app;
}

const about = () => document.querySelector("[data-knowledge-about]") as HTMLElement;
/** What the page says in one line about whose text it is. */
const whose = () =>
  [...document.querySelectorAll("[data-origin]")].map(({ textContent }) => textContent);
const fact = (name: string) =>
  within(about()).getByText(name, { selector: "dt" }).nextElementSibling?.textContent;
const tree = () => screen.getByRole("navigation", { name: "Inhaltsverzeichnis" });
const article = () => screen.getByRole("article");
/** The text is read in a step of its own after the page is there. */
const reads = (text: string) => waitFor(() => expect(article().textContent).toContain(text));

test("a page of a wiki says whose it is, how far it can be trusted and when it was read", async () => {
  await open(
    server({
      pages: [
        page("a", {
          lost: [
            { code: "table-simplified", count: 2 },
            { code: "chart", count: 1 },
          ],
        }),
      ],
    }),
  );
  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Page a");
  expect(screen.getByRole("heading", { level: 1 }).firstElementChild?.getAttribute("lang")).toBe(
    "en",
  );
  const words = about().textContent;
  expect(words).toContain(
    "Das Wiki von Beispiel AG. Hat Ihr Unternehmen eine eigene Anleitung dazu, gilt diese.",
  );
  expect(words).toContain("Beschreibt den Standard des Herstellers, nicht Ihre Anpassungen.");
  expect(whose()).toEqual(["Vom Hersteller · Version 24"]);
  expect(words).toContain("Auszug, vereinfacht.");
  expect(words).toContain("2 Tabellen vereinfacht, 1 Diagramm fehlt");
  expect(fact("System oder Modul")).toBe("ERP");
  expect(fact("Lebenszyklus des Systems")).toBe("Auslaufend");
  expect(fact("Wissensquelle")).toBe("Hersteller-Wiki");
  expect(fact("Rechteinhaber")).toBe("Beispiel AG");
  expect(fact("Lizenz oder Bedingungen")).toBe("CC BY 4.0");
  expect(fact("Beschriebene Version")).toBe("24");
  expect(fact("Datum")).toBe("Zuletzt gelesen am 03.11.2026");
  expect(fact("Original")).toBe("https://wiki.example.com/a");
  expect(words).not.toContain("Stand ");
  // A new tab, and the wiki does not learn where somebody came from.
  const original = screen.getByRole("link", { name: /^Zum Original/ });
  expect(original.getAttribute("href")).toBe("https://wiki.example.com/a");
  expect(original.getAttribute("target")).toBe("_blank");
  expect(original.getAttribute("rel")).toContain("noreferrer");
});

test("a page of a file names its edition and its place, and is no excerpt while nothing was lost", async () => {
  const file = { kind: "file", file: "handbuch.pdf", page: 12 } as const;
  const details = { kind: "files", publisher: "own", version: null, licence: null } as const;
  await open(
    server({
      source: source({ ...details, rightsHolder: null }, "element:erp.einkauf"),
      pages: [
        page("a", { original: file, version: "7.2" }),
        page("b", { original: file, date: "2014-05-01" }),
      ],
    }),
  );
  expect(fact("System oder Modul")).toBe("ERP · Einkauf");
  // Each has its own: the module goes before its system does.
  expect(fact("Lebenszyklus des Systems")).toBe("Auslaufend");
  expect(fact("Lebenszyklus des Moduls")).toBe("Abgekündigt");
  expect(fact("Rechteinhaber")).toBe("Unbekannt");
  expect(fact("Lizenz oder Bedingungen")).toBe("Unbekannt");
  expect(fact("Beschriebene Version")).toBe("7.2");
  expect(fact("Original")).toBe("handbuch.pdf, Seite 12");
  expect(fact("Datum")).toBe("Ausgabe unbekannt, eingelesen am 03.11.2026");
  expect(about().textContent).not.toContain("Auszug");
  expect(about().textContent).not.toContain("veraltet");
  expect(about().textContent).not.toContain("Standard des Herstellers");
  expect(screen.queryByRole("link", { name: /^Zum Original/ })).toBeNull();
});

test.each([
  ["files", "vendor", "Beispiel AG", "Vom Hersteller", "Das Handbuch von Beispiel AG. "],
  ["files", "vendor", null, "Vom Hersteller", "Ein Handbuch des Herstellers. "],
  ["wiki", "vendor", null, "Vom Hersteller", "Das Wiki des Herstellers. "],
  ["files", "other", "Beispiel eV", "Von außerhalb", "Eine Unterlage von Beispiel eV, nicht vom "],
  ["wiki", "other", "Beispiel eV", "Aus dem Internet", "Das Wiki von Beispiel eV, nicht vom Herst"],
  ["files", "other", null, "Von außerhalb", "Eine Unterlage von außerhalb, nicht vom Hersteller. "],
  ["wiki", "other", null, "Aus dem Internet", "Ein Wiki aus dem Internet, nicht vom Hersteller. "],
  ["files", "own", "Muster", "Interne Unterlage", "In C4visual hat sie niemand freigegeben. "],
  ["wiki", "own", null, "Interne Unterlage", "In C4visual hat es niemand freigegeben. "],
] as const)(
  "%s of %s (%s) name their origin",
  async (kind, publisher, rightsHolder, mark, says) => {
    const details = { kind, publisher, rightsHolder, version: null } as const;
    await open(
      server({ source: source(details), pages: [page("a"), page("b", { version: "7.2" })] }),
    );
    // Nobody knows the version: only the origin stands there.
    expect(whose()).toEqual([mark]);
    expect(about().textContent).toContain(says);
    expect(about().textContent).toContain(
      publisher === "own"
        ? "Gibt es eine freigegebene Anleitung dazu, gilt diese."
        : "Hat Ihr Unternehmen eine eigene Anleitung dazu, gilt diese.",
    );
    expect(document.body.textContent).not.toMatch(/Nicht freigegeben|Gilt in Ihrem Unternehmen/);
  },
);

test("whose text it is stands first on the page and is read out at the heading a hit leads to", async () => {
  const api = server({ pages: [page("a", { version: "7.2", text: "Eins\n\n## Zwei\n\nDrei" })] });
  await open(api, `${at("a")}?at=1`);
  const heading = await screen.findByRole("heading", { name: "Zwei" });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  // The version of the page goes before that of its source, and it stands there once.
  expect(whose()).toEqual(["Vom Hersteller · Version 7.2"]);
  const says = (one: Element) =>
    document.getElementById(one.getAttribute("aria-describedby") ?? "")?.textContent;
  expect(says(heading)).toBe("Vom Hersteller · Version 7.2");
  // Told once.
  expect(says(article())).toBeUndefined();
  const line = document.querySelector("[data-whose-word]") as HTMLElement;
  expect(article().firstElementChild).toBe(line);
  // Nothing to press in it, and nothing that speaks by itself while somebody scrolls.
  expect(line.querySelector("a, button, [tabindex], [aria-live], [role=status]")).toBeNull();
});

test("an old edition says of when it is", async () => {
  await open(
    server({
      source: source({ kind: "files" }),
      pages: [
        page("a", {
          original: { kind: "file", file: "schulung.pptx", slide: 3 },
          date: "2014-05-01",
          outdated: true,
        }),
      ],
    }),
  );
  expect(fact("Datum")).toBe("Ausgabe 01.05.2014, eingelesen am 03.11.2026");
  expect(fact("Original")).toBe("schulung.pptx, Folie 3");
  expect(about().textContent).toContain("Möglicherweise veraltet.");
});

test("links between pages stay in the app, one to a page that is not there is text, and nothing foreign runs or loads", async () => {
  const hash = "f".repeat(64);
  const url = `${API}/pictures/${hash}`;
  const text = [
    `[Other](page:${key("e")}) and [Lost](page:${key("c")}).`,
    "<script>alert(1)</script> <img src=x onerror=alert(1)>",
    "[Outside](https://elsewhere.example.com/x) [Bad](javascript:alert(1))",
    `![Mask](picture:${hash}) ![Gone](picture:${"e".repeat(64)}) ![Far](https://elsewhere.example.com/x.png)`,
  ].join("\n\n");
  const api = server({
    pages: [
      page("a", {
        text,
        // The text names the place where the page stands today, and the link leads to its address.
        links: [{ page: key("e"), key: key("b") }],
        pictures: [
          { hash, state: "stored", url, type: "image/png", width: 40, height: 30 },
          { hash: "e".repeat(64), state: "removed" },
        ],
      }),
      page("b"),
    ],
  });
  const { user } = await open(api);
  const inside = within(article());
  await inside.findByRole("link", { name: "Other" });
  expect(inside.queryByRole("link", { name: "Lost" })).toBeNull();
  expect(inside.getByText(/and Lost\./)).toBeDefined();
  expect(article().querySelector("script")).toBeNull();
  expect(article().textContent).toContain("<script>alert(1)</script>");
  expect([...article().querySelectorAll("img")].map((one) => one.getAttribute("src"))).toEqual([
    url,
  ]);
  expect(article().textContent).toContain("Gone");
  const targets = [...article().querySelectorAll("a")].map((one) => one.getAttribute("href"));
  expect(targets.some((target) => target?.startsWith("javascript"))).toBe(false);
  expect(inside.getByRole("link", { name: /^Outside/ }).getAttribute("rel")).toContain(
    "noreferrer",
  );
  await user.click(inside.getByRole("link", { name: "Other" }));
  await reads("Text of b");
  // The link went with its text: a keyboard goes on in the new page.
  expect(document.activeElement).toBe(article());
});

test("a scan says that it is only a picture, and a page that was not read says why and where it is", async () => {
  const file = { kind: "file", file: "handbuch.pdf", page: 9 } as const;
  const hash = "f".repeat(64);
  const api = server({
    source: source({ kind: "files" }),
    pages: [
      page("a", {
        original: file,
        text: `![Seite 9](picture:${hash})`,
        lost: [{ code: "scanned", count: 1 }],
        pictures: [{ hash, state: "stored", url: `${API}/pictures/${hash}` }],
      }),
      page("b", { original: file, text: "", unread: "too-slow" }),
    ],
    levels: { top: [[row("a"), row("b")]] },
  });
  const { user } = await open(api);
  expect(article().textContent).toContain("Diese Seite ist im Original ein Bild ohne Text.");
  await waitFor(() => expect(article().querySelector("img")).not.toBeNull());
  await user.click(within(tree()).getByRole("link", { name: "Page b" }));
  await waitFor(() =>
    expect(article().textContent).toContain(
      "Diese Seite wurde nicht gelesen. Das Lesen hat zu lange gedauert. Sie finden sie im Original: handbuch.pdf, Seite 9.",
    ),
  );
});

test("text a scanner has recognised is not called missing, but uncertain", async () => {
  const api = server({
    source: source({ kind: "files" }),
    pages: [
      page("a", {
        original: { kind: "file", file: "archiv.pdf", page: 1 },
        text: "Meldung DMS-4711",
        lost: [
          { code: "scanned", count: 1 },
          { code: "recognised-text", count: 1 },
          { code: "table-printed", count: 2 },
        ],
      }),
    ],
    levels: { top: [[row("a")]] },
  });
  await open(api);
  expect(article().textContent).toContain(
    "automatisch erkannt: Buchstaben und Zahlen können falsch sein",
  );
  expect(article().textContent).not.toContain("ein Bild ohne Text");
  expect(document.body.textContent).toContain("2 Tabellen wie gedruckt");
});

test("a page whose order is uncertain says so above its text, and where to look", async () => {
  const api = server({
    source: source({ kind: "files" }),
    pages: [
      page("a", {
        original: { kind: "file", file: "stoerungen.pdf", page: 4 },
        text: "Pumpe steht",
        lost: [{ code: "layout-doubtful", count: 1 }],
      }),
    ],
    levels: { top: [[row("a")]] },
  });
  await open(api);
  expect(article().textContent).toContain(
    "Die Reihenfolge des Textes auf dieser Seite ist unsicher. Bitte sehen Sie im Original nach: stoerungen.pdf, Seite 4.",
  );
  expect(document.body.textContent).not.toContain("Anders als im Original");
});

test("the tree opens down to the page, loads a level when it is opened, and more pages on request", async () => {
  const above = [{ key: key("a"), title: "Page a" }];
  const api = server({
    pages: [page("a"), page("b", { above }), page("d")],
    levels: {
      top: [[row("a", 1), row("c", 1)], [row("d")]],
      a: [[row("b")]],
      c: [[row("e")]],
    },
  });
  const { user } = await open(api, at("b"));
  const inTree = within(tree());
  expect((await inTree.findByRole("link", { name: "Page b" })).getAttribute("aria-current")).toBe(
    "page",
  );
  expect(inTree.queryByRole("link", { name: "Page e" })).toBeNull();
  const opener = inTree.getByRole("button", { name: "Unterseiten von „Page c“" });
  expect(opener.getAttribute("aria-expanded")).toBe("false");
  opener.focus();
  await user.keyboard("{Enter}");
  await inTree.findByRole("link", { name: "Page e" });
  expect(opener.getAttribute("aria-expanded")).toBe("true");
  expect(inTree.queryByRole("link", { name: "Page d" })).toBeNull();
  await user.click(inTree.getByRole("button", { name: "Weitere Seiten" }));
  await user.click(await inTree.findByRole("link", { name: "Page d" }));
  await reads("Text of d");
  // What was opened stays open from page to page.
  expect(inTree.getByRole("link", { name: "Page e" })).toBeDefined();
  expect(inTree.queryByRole("button", { name: "Weitere Seiten" })).toBeNull();
});

test("a source with one file opens with its table of contents unfolded, and it can be closed", async () => {
  const levels = { top: [[row("f", 2)]], f: [[row("a"), row("b")]] };
  const { user } = await open(server({ levels }), HOME);
  await within(tree()).findByRole("link", { name: "Page a" });
  await user.click(within(tree()).getByRole("button", { name: "Unterseiten von „Page f“" }));
  expect(within(tree()).queryByRole("link", { name: "Page a" })).toBeNull();
});

test("with more than one file each stays closed", async () => {
  const levels = { top: [[row("f", 2), row("e", 2)]], f: [[row("a")]] };
  const api = server({ levels });
  await open(api, HOME);
  expect(within(tree()).getAllByRole("link")).toHaveLength(2);
  expect(api.asked.filter((one) => one.includes("parent"))).toEqual([]);
});

test("a page that is not among those loaded of its level stands in the tree all the same, once", async () => {
  const api = server({
    pages: [page("d")],
    levels: { top: [[row("a")], [row("d")]] },
  });
  const { user } = await open(api, at("d"));
  const inTree = within(tree());
  expect(inTree.getByRole("link", { name: "Page d" }).getAttribute("aria-current")).toBe("page");
  await user.click(inTree.getByRole("button", { name: "Weitere Seiten" }));
  await waitFor(() => expect(inTree.queryByRole("button", { name: "Weitere Seiten" })).toBeNull());
  expect(inTree.getAllByRole("link", { name: "Page d" })).toHaveLength(1);
});

test("the button for phones shows the tree, and the page chosen in it hides it again", async () => {
  const api = server({ pages: [page("a"), page("b")], levels: { top: [[row("a"), row("b")]] } });
  const { user } = await open(api);
  const inTree = within(tree());
  const show = inTree.getByRole("button", { name: "Inhaltsverzeichnis zeigen" });
  expect(show.getAttribute("aria-expanded")).toBe("false");
  await user.click(show);
  expect(show.getAttribute("aria-expanded")).toBe("true");
  await user.click(inTree.getByRole("link", { name: "Page b" }));
  await reads("Text of b");
  expect(show.getAttribute("aria-expanded")).toBe("false");
});

test("a page that stands apart in the tree opens what is below it", async () => {
  const api = server({
    pages: [page("d", { children: 1 })],
    levels: { top: [[row("a")], [row("d", 1)]], d: [[row("e")]] },
  });
  await open(api, at("d"));
  expect(await within(tree()).findByRole("link", { name: "Page e" })).toBeDefined();
});

test("on a phone the date and the original stay in sight, and a button opens what else is said of the source", async () => {
  const { user } = await open(server({}));
  const button = within(about()).getByRole("button", { name: "Angaben zur Quelle" });
  expect(button.getAttribute("aria-expanded")).toBe("false");
  const rest = document.getElementById(button.getAttribute("aria-controls") ?? "") as HTMLElement;
  // jsdom hides nothing: the classes say what a phone hides. From a tablet on both lists are one.
  expect(rest.className).toContain("max-sm:hidden");
  expect(within(rest).getByText("Rechteinhaber")).toBeDefined();
  for (const name of ["Datum", "Original"]) {
    expect(within(rest).queryByText(name, { selector: "dt" })).toBeNull();
    expect(fact(name)).toBeDefined();
  }
  button.focus();
  await user.keyboard("{Enter}");
  expect(button.getAttribute("aria-expanded")).toBe("true");
  expect(rest.className).not.toContain("max-sm:hidden");
});

test("without a page the tree is there on a phone, too", async () => {
  const { user } = await open(server({}), HOME);
  const hide = within(tree()).getByRole("button", { name: "Inhaltsverzeichnis ausblenden" });
  expect(hide.getAttribute("aria-expanded")).toBe("true");
  await user.click(hide);
  expect(hide.getAttribute("aria-expanded")).toBe("false");
});

test("from the tree a keyboard reaches the text in one step", async () => {
  const { user } = await open(server({}));
  within(tree()).getByRole("button", { name: "Zum Text der Seite" }).focus();
  await user.keyboard("{Enter}");
  expect(document.activeElement).toBe(article());
});

test("the question about a page of a file does not promise that nothing comes back", async () => {
  await open(server({ source: source({ kind: "files" }) }), at("a"), {
    session: session({ role: "expert" }),
    preferences: { audience: "expert" },
  });
  screen.getByRole("button", { name: "Seite endgültig entfernen" }).click();
  const text = (await screen.findByRole("dialog")).textContent;
  expect(text).toContain("jede Seite mit demselben Text");
  expect(text).toContain("nennt der vorbereitete Stand die Stelle");
  expect(text).not.toContain("Kein neuer Stand");
});

test("a page somebody else took out meanwhile leaves the tree, too, with its title", async () => {
  const levels: Record<string, KnowledgeTreePage[][]> = { top: [[row("a"), row("b")]] };
  const api = server({ pages: [page("a"), page("b")], levels });
  const { user } = await open(api);
  api.take("b");
  levels.top = [[row("a")]];
  await user.click(within(tree()).getByRole("link", { name: "Page b" }));
  await reads("Diese Seite gibt es in der Wissensquelle nicht.");
  await waitFor(() => expect(within(tree()).queryByRole("link", { name: "Page b" })).toBeNull());
});

test("an address that was cut off is one of no page", async () => {
  const api = server({});
  api.failing.add("GET /pages/abc");
  await open(api, `${HOME}/abc`);
  await reads("Diese Seite gibt es in der Wissensquelle nicht.");
  expect(screen.queryByRole("button", { name: "Erneut versuchen" })).toBeNull();
});

test("a page that is gone leads to its source, and a source that is gone says so", async () => {
  const { user } = await open(server({}), at("9"));
  expect(article().textContent).toContain("Diese Seite gibt es in der Wissensquelle nicht.");
  await user.click(screen.getByRole("link", { name: "Zu den Seiten der Wissensquelle" }));
  await waitFor(() =>
    expect(article().textContent).toContain("Wählen Sie eine Seite im Inhaltsverzeichnis."),
  );
});

test("the address of a page that was there once says since when it is gone", async () => {
  const api = server({});
  const routes = async (request: ApiRequest) =>
    request.url.endsWith(`/pages/${key("9")}`)
      ? json(410, { code: "knowledge_page_gone", message: "gone", details: { since: AT } })
      : api.routes(request);
  await open({ ...api, routes }, at("9"));
  await reads("Diese Seite gibt es seit dem 03.11.2026 nicht mehr in der Wissensquelle.");
  expect(screen.getByRole("link", { name: "Zu den Seiten der Wissensquelle" })).toBeDefined();
});

test("a source that is gone, and every source below the demo company", async () => {
  await open(server({ source: undefined }));
  expect(screen.getByText(/^Diese Wissensquelle gibt es hier nicht/)).toBeDefined();
});

test("the demo company shows no source of the install and asks for none", async () => {
  const api = server({});
  await open(api, at("a", "demo/main"));
  expect(screen.getByText(/^Diese Wissensquelle gibt es hier nicht/)).toBeDefined();
  expect(api.asked).toEqual([]);
});

test.each([["stopped", "Unvollständig: Das Lesen kam nicht bis zum Ende."]] as const)(
  "a prepared state that is %s says so",
  async (status, text) => {
    const prepared = preparedFor(true);
    const maintenance = prepared?.open ? { ...prepared, open: { ...prepared.open, status } } : null;
    await open(server({ source: source({ maintenance }) }), `${at("a")}?prepared=true`);
    expect(about().textContent).toContain(text);
  },
);

const GROWING = "Dieser Stand wird gerade noch vorbereitet";
const READY = "Dieser Stand ist fertig vorbereitet und noch nicht in Verwendung.";
const PREPARED = "Dieser Stand ist nur vorbereitet";
const filling = (kind: "files" | "wiki", status: "filling" | "complete" = "filling") => {
  const prepared = preparedFor(true);
  const maintenance = prepared?.open ? { ...prepared, open: { ...prepared.open, status } } : null;
  return source({ kind, maintenance });
};
const siteAt = (status: "reading" | "paused"): KnowledgeSiteResponse => ({
  ...{ hosts: ["wiki.example.com:443"], container: true, mostPages: 1000 },
  progress: {
    ...{ start: "https://wiki.example.com/", pictures: false, status, byPerson: false },
    ...{ closed: null, left: 3, questions: 3, pause: 1, startedAt: AT },
  },
});
const NONE = { added: 0, changed: 0, same: 0, gone: 0 };
const filesOf = (...statuses: KnowledgeFile["status"][]): KnowledgeFilesResponse => ({
  open: {
    ...{ state: STATE, changedAt: AT, live: null, fallingAway: [] },
    answers: { basis: "contract", text: "Vertrag", ai: false, rightsHolder: "Beispiel AG" },
    files: statuses.map((status, index) => ({
      ...{ id: ID.replace(/.$/, String(index)), name: `${index}.pdf`, bytes: 1, title: "Handbuch" },
      ...{ version: null, edition: null, status, reason: null, pictures: true, restricted: false },
      ...{ copyConfirmed: false, pages: 1, textless: 0, tables: 0, pictureCount: 0, lost: [] },
      page: null,
    })),
    counts: statuses.includes("reading") ? null : NONE,
  },
  ...{ inUse: [], confirmed: null, limits: { files: 200, bytes: 1 } },
});

test.each([
  ["a file is being read", ["read", "reading"], [GROWING, PREPARED]],
  ["every file is read", ["read", "failed"], [READY]],
  ["a file is not sent yet", ["read", "waiting"], [PREPARED]],
  ["no file could be read", ["failed"], [PREPARED]],
] as const)("the prepared pages of files, while %s", async (_, statuses, says) => {
  await open(
    server({ source: filling("files"), files: () => filesOf(...statuses) }),
    `${at("a")}?prepared=true`,
  );
  await waitFor(() =>
    expect(
      [GROWING, READY, PREPARED].filter((text) => document.body.textContent.includes(text)),
    ).toEqual(says),
  );
});

test("the prepared pages of a wiki say that they are ready once the last one is there, without a reload", async () => {
  const api = server({ source: filling("wiki"), site: () => siteAt("reading") });
  const { queryClient } = await open(api, `${at("a")}?prepared=true`);
  await waitFor(() => expect(about().textContent).toContain(GROWING));
  expect(document.body.textContent).not.toContain(READY);
  // It asks again by itself while pages come in.
  const asksAgain = (one: KnowledgeSource) =>
    (knowledgeSourceQuery(ID).refetchInterval as (query: unknown) => unknown)({
      state: { data: one },
    });
  expect(asksAgain(filling("wiki"))).toBe(3000);
  api.now.source = filling("wiki", "complete");
  await queryClient.refetchQueries({ queryKey: ["knowledge-sources", "one"] });
  await waitFor(() => expect(document.body.textContent).toContain(READY));
  expect(document.body.textContent).not.toContain(GROWING);
  expect(asksAgain(filling("wiki", "complete"))).toBe(false);
  // Files wait for a person, for hours.
  expect(asksAgain(filling("files"))).toBe(false);
});

test("while files are still to be sent the page asks on, also between two of them: another tab may send them", () => {
  const asksAgain = (...statuses: KnowledgeFile["status"][]) =>
    (knowledgeFilesQuery(ID).refetchInterval as (query: unknown) => unknown)({
      state: { data: filesOf(...statuses) },
    });
  expect(asksAgain("read", "reading", "waiting")).toBe(3000);
  // Nobody may send them for hours.
  expect(asksAgain("read", "waiting")).toBe(10_000);
  expect(asksAgain("read", "failed", "left-out")).toBe(false);
});

/** Opens a prepared state whose page a has pages below it, then brings one more of those. */
async function growing(api: ReturnType<typeof server>) {
  const app = await open(api, `${at("a")}?prepared=true`);
  await within(tree()).findByRole("link", { name: "Page b" });
  expect(within(tree()).queryByRole("link", { name: "Page c" })).toBeNull();
  const levels = () => api.asked.filter((one) => one.startsWith("GET /pages?")).length;
  return { ...app, levels };
}
const LEVELS = { top: [[row("a", 1)]], a: [[row("b")]] };

test("when the reading of a site ends, the open levels of the tree get what came later, and stay open", async () => {
  const levels: { top: KnowledgeTreePage[][]; a: KnowledgeTreePage[][] } = structuredClone(LEVELS);
  const pages = [page("a", { children: 1 }), page("b")];
  const site = () => siteAt("reading");
  const api = server({ source: filling("wiki"), site, pages, levels });
  const { queryClient, levels: asked } = await growing(api);
  levels.a = [[row("b"), row("c")]];
  const before = asked();
  // Not with every page that comes in: a level may have thousands.
  await queryClient.refetchQueries({ queryKey: ["knowledge-sources", "one"] });
  expect(asked()).toBe(before);
  api.now.source = filling("wiki", "complete");
  await queryClient.refetchQueries({ queryKey: ["knowledge-sources", "one"] });
  await within(tree()).findByRole("link", { name: "Page c" });
  expect(within(tree()).getByRole("link", { name: "Page b" })).toBeDefined();
});

test("a file that was read meanwhile brings its pages into the open tree, though nobody saw it being read", async () => {
  const levels: { top: KnowledgeTreePage[][]; a: KnowledgeTreePage[][] } = structuredClone(LEVELS);
  const pages = [page("a", { children: 1 }), page("b")];
  let files = filesOf("read", "waiting");
  const api = server({ source: filling("files"), files: () => files, pages, levels });
  const { queryClient, levels: asked } = await growing(api);
  const before = asked();
  await queryClient.refetchQueries({ queryKey: ["knowledge-sources", "files"] });
  expect(asked()).toBe(before);
  levels.top = [[row("a", 1), row("c")]];
  files = filesOf("read", "read");
  if (files.open !== null) files.open.changedAt = "2026-11-03T08:05:00.000Z";
  await queryClient.refetchQueries({ queryKey: ["knowledge-sources", "files"] });
  await within(tree()).findByRole("link", { name: "Page c" });
  expect(within(tree()).getByRole("link", { name: "Page b" })).toBeDefined();
});

test("a site that was stopped brings no pages: nobody is told to wait, but that some are missing", async () => {
  const api = server({ source: filling("wiki"), site: () => siteAt("paused") });
  await open(api, `${at("a")}?prepared=true`);
  await waitFor(() => expect(about().textContent).toContain("Unvollständig: Das Lesen kam nicht"));
  expect(document.body.textContent).toContain(PREPARED);
  expect(document.body.textContent).not.toContain(GROWING);
});

test("a source without pages says so and shows no tree", async () => {
  await open(server({ source: source({ live: null }) }), HOME);
  expect(article().textContent).toContain("Noch kein Inhalt.");
  expect(screen.queryByRole("navigation", { name: "Inhaltsverzeichnis" })).toBeNull();
});

test("a snapshot says that the page is one of today, and a system it does not have is named as such", async () => {
  await open(server({ source: source({}, "element:mes") }), at("a", "snapshot/alt"));
  expect(screen.getByText(/^Sie sehen die Wissensquelle von heute/)).toBeDefined();
  expect(fact("System oder Modul")).toBe("Nicht in dieser Version");
  await reads("Text of a");
});

/** What those who maintain sources get of a prepared state; `visible`: whether this person may look into it. */
const preparedFor = (visible: boolean): Details["maintenance"] => ({
  basis: null,
  aiAnswer: null,
  open: {
    id: STATE,
    status: "complete",
    reason: null,
    preparedBy: "Eva Beispiel",
    preparedKind: "person",
    since: AT,
    changedAt: AT,
    visible,
  },
  failed: null,
});

test.each([
  ["a reader", null],
  ["an Expert who did not upload it", preparedFor(false)],
] as const)("the address of a prepared state tells %s nothing of it", async (_, maintenance) => {
  const api = server({ source: source({ maintenance }) });
  const { user } = await open(api, `${at("a")}?prepared=true`);
  expect(screen.getByText("Diese Seite gibt es hier nicht.")).toBeDefined();
  expect(document.body.textContent).not.toMatch(/vorbereitet/i);
  expect(api.asked).toEqual(["GET "]);
  await user.click(screen.getByRole("link", { name: "Zu den Seiten der Wissensquelle" }));
  await reads("Wählen Sie eine Seite im Inhaltsverzeichnis.");
});

test("the table of contents of a prepared state says in words which pages are new or changed", async () => {
  const levels = {
    top: [[row("a"), { ...row("b"), change: "added" }, { ...row("c"), change: "changed" }]],
  } as const;
  const api = server({ source: source({ maintenance: preparedFor(true) }), levels });
  await open(api, `${at("a")}?prepared=true`, { session: session({ role: "expert" }) });
  await waitFor(() =>
    expect(
      within(tree())
        .getAllByRole("link")
        .map(({ textContent }) => textContent),
    ).toEqual(["Page a", "Page b Neu", "Page c Geändert"]),
  );
});

test("a folder says in words how many new and changed pages stand in it, closed and open (#936)", async () => {
  const inside = (added: number, changed: number) => ({ inside: { added, changed } });
  const levels = {
    top: [
      [
        { ...row("b", 1), change: "changed", ...inside(1200, 5) },
        { ...row("c", 1), ...inside(0, 1) },
        { ...row("d", 1), ...inside(2, 0) },
      ],
    ],
    b: [[row("e")]],
  } as const;
  const api = server({ source: source({ maintenance: preparedFor(true) }), levels });
  const { user } = await open(api, `${at("a")}?prepared=true`, {
    session: session({ role: "expert" }),
  });
  const names = () =>
    within(tree())
      .getAllByRole("link")
      .map(({ textContent }) => textContent);
  await waitFor(() =>
    expect(names()).toEqual(
      expect.arrayContaining([
        "Page b Geändert darin 5 geändert, 1.200 neu",
        "Page c darin 1 geändert",
        "Page d darin 2 neu",
      ]),
    ),
  );
  await user.click(within(tree()).getByRole("button", { name: /Page b/ }));
  await waitFor(() => expect(names()).toContain("Page e"));
  expect(names()).toContain("Page b Geändert darin 5 geändert, 1.200 neu");
});

describe("what is different in a changed page (#936)", () => {
  async function compared(
    now: Partial<KnowledgePage>,
    was: Partial<KnowledgePage>,
    links: KnowledgePageInUse["links"] = [],
  ) {
    const api = server({
      source: source({ maintenance: preparedFor(true) }),
      pages: [page("a", now)],
      inUse: { links, page: page("b", { title: "Page a", ...was }) },
    });
    const app = await open(api, `${at("a")}?prepared=true`, {
      session: session({ role: "expert" }),
    });
    const choice = await screen.findByRole("group", { name: "Was von der Seite gezeigt wird" });
    const asked = () => api.asked.includes(`GET /pages/${key("b")}`);
    // It begins with the new text, and the page in use is loaded only when somebody asks.
    expect(asked()).toBe(false);
    expect(within(choice).getByRole("button", { pressed: true }).textContent).toBe("Neuer Stand");
    await app.user.click(within(choice).getByRole("button", { name: "Was sich geändert hat" }));
    await waitFor(() => expect(asked()).toBe(true));
    await waitFor(() => expect(document.querySelector("[data-knowledge-differs]")).not.toBeNull());
    await queriesSettled(app.queryClient);
    return { ...app, choice };
  }
  const said = () => document.querySelector("[data-knowledge-differs]")?.textContent ?? "";
  const marked = (what: "ins" | "del") =>
    [...document.querySelectorAll(`article ${what}`)].map(({ textContent }) => textContent);

  test("words: struck through and underlined, and said to who does not see it", async () => {
    const { user, choice } = await compared(
      { text: "Ab 6.000 EUR prüft die Leitung den Beleg." },
      { text: "Ab 5.000 EUR prüft die Leitung den Beleg." },
    );
    await waitFor(() => expect(marked("del")).toEqual(["Entfernt: 5.000"]));
    expect(marked("ins")).toEqual(["Neu: 6.000"]);
    expect(said()).toBe("");
    // One switch for the page, with the legend beside it; „Neuer Stand“ is the whole text.
    const row = document.querySelector("[data-knowledge-comparison]");
    expect(row?.querySelector("[data-difference-legend]")?.textContent).toBe("neuentfernt");
    expect(screen.queryByRole("button", { name: "Ganzer Text" })).toBeNull();
    // The words of the app are read in its language, though the page is English.
    expect(document.querySelector("article ins .sr-only")?.getAttribute("lang")).toBe("de");
    await user.click(within(choice).getByRole("button", { name: "Neuer Stand" }));
    expect(marked("del")).toEqual([]);
    expect(document.querySelector("[data-difference-legend]")).toBeNull();
  });

  test("a title, what was lost in reading, the version and the date", async () => {
    await compared(
      {
        title: "Neu & <gut>",
        lost: [{ code: "chart", count: 2 }],
        version: "25",
        date: "2026-12-01",
      },
      { title: "Alt", version: "24", date: "2026-11-01", text: "Text of a" },
    );
    await waitFor(() => expect(said()).toContain("Text, Bilder und Links sind gleich."));
    expect(said()).toContain("Neuer Titel: „Neu & <gut>“. Bisher: „Alt“.");
    expect(said()).toMatch(
      /Beim Einlesen ging anderes verloren als bisher\. Jetzt: .*2.*\. Bisher: nichts\./,
    );
    expect(said()).toContain("Version jetzt: 25. Bisher: 24.");
    expect(said()).toMatch(/Datum der Seite jetzt: .*12.*2026\. Bisher: .*11.*2026\./);
  });

  test("a picture that is gone, and one that took the place of another", async () => {
    const picture = (digits: string) => `![Maske](picture:${digits.repeat(32)})`;
    await compared({ text: "Text of a" }, { text: `Text of a\n\n${picture("a1")}` });
    // In words, too: a paler picture alone says nothing in black and white.
    await waitFor(() => expect(marked("del").join()).toContain("Entferntes Bild"));
    cleanup();
    await compared({ text: "Text of a", pictures: [] }, { text: `Text of a ${picture("a1")}` });
    await waitFor(() => expect(marked("del").join()).toContain("Entferntes Bild"));
  });

  test("only a link that leads elsewhere; one that leads to the same page is no difference", async () => {
    const text = (digit: string) => `See [there](page:${key(digit)}).`;
    const links = (place: string, address: string) => [{ page: key(place), key: key(address) }];
    const was = { text: text("1"), links: links("1", "c") };
    const label = { text: text("2"), links: links("2", "f") };
    const open = async (address: string) => {
      const api = server({
        source: source({ maintenance: preparedFor(true) }),
        pages: [page("a", label)],
        inUse: { links: links("2", address), page: page("b", { title: "Page a", ...was }) },
      });
      const app = await renderApp({
        url: `${at("a")}?prepared=true`,
        session: session({ role: "expert" }),
        refs: REFS,
        routes: api.routes,
        workspace: { result, files: FILES, commit: COMMIT },
      });
      await app.user.click(await screen.findByRole("button", { name: "Was sich geändert hat" }));
    };
    await open("d");
    await waitFor(() => expect(said()).toBe("Der Text ist gleich. Nur Links führen woanders hin."));
    const hrefs = [...document.querySelectorAll("article del a, article ins a")].map((link) =>
      link.getAttribute("href"),
    );
    // The old one where it still is, the new one in the prepared state, by the address it has there.
    expect(hrefs[0]).toMatch(new RegExp(`${key("c")}$`));
    expect(hrefs[1]).toContain(`${key("f")}?prepared=true`);
    cleanup();
    await open("c");
    await waitFor(() => expect(said()).toContain("das hier nicht zu sehen ist"));
  });

  test("nothing of it can be seen: a sentence says so, never an empty comparison", async () => {
    await compared({}, { text: "Text of a" });
    await waitFor(() =>
      expect(said()).toBe(
        "Text, Titel, Bilder und Links sind gleich. Geändert hat sich nur etwas, das hier nicht zu sehen ist, zum Beispiel die Nummer der Fassung im Original.",
      ),
    );
  });

  test("one of the two could not be read", async () => {
    const api = server({
      source: source({ maintenance: preparedFor(true) }),
      inUse: { page: page("b", { text: "", unread: "too-slow" }) },
    });
    const { user } = await open(api, `${at("a")}?prepared=true`, {
      session: session({ role: "expert" }),
    });
    await user.click(await screen.findByRole("button", { name: "Was sich geändert hat" }));
    await screen.findByText(/^Eine der beiden Fassungen konnte nicht gelesen werden/);
  });

  test("texts with nothing in common stand beside each other", async () => {
    await compared({ text: "Ganz neu geschrieben." }, { text: "Ein alter Absatz dazu." });
    await screen.findByRole("region", { name: "Bisheriger Stand" });
    expect(screen.getByRole("region", { name: "Neuer Stand" }).textContent).toContain("Ganz neu");
    // Nothing is struck through here, so there is nothing to explain.
    expect(document.querySelector("[data-difference-legend]")).toBeNull();
  });

  test("a page that is not marked has no such choice", async () => {
    const api = server({ source: source({ maintenance: preparedFor(true) }) });
    await open(api, `${at("a")}?prepared=true`, { session: session({ role: "expert" }) });
    expect(api.asked).toContain(`GET /state/pages/${key("a")}/in-use`);
    expect(screen.queryByRole("button", { name: "Was sich geändert hat" })).toBeNull();
    cleanup();
    const used = server({});
    await open(used);
    expect(used.asked.join()).not.toContain("in-use");
  });
});

test("a prepared state is marked, asks for its own pages, and its links stay in it", async () => {
  const api = server({
    source: source({
      live: { state: STATE, pages: 5, since: AT, incomplete: true, dictionary: null },
      maintenance: preparedFor(true),
    }),
  });
  await open(api, `${at("a")}?prepared=true`, { session: session({ role: "expert" }) });
  expect(screen.getByText(/^Dieser Stand ist fertig vorbereitet/)).toBeDefined();
  expect(api.asked).toContain(`GET /pages/${key("a")}?prepared=true`);
  expect(api.asked).toContain("GET /pages?prepared=true");
  // Of the prepared state, not of the one in use.
  expect(about().textContent).not.toContain("Unvollständig");
  expect(within(tree()).getByRole("link", { name: "Page a" }).getAttribute("href")).toContain(
    "prepared=true",
  );
});

test.each([
  ["viewer", "keyuser", false],
  ["keyuser", "keyuser", false],
  ["expert", "management", false],
  ["expert", "expert", true],
  ["admin", "keyuser", true],
] as const)("%s in %s mode: taking a page out is offered: %s", async (role, audience, offered) => {
  await open(server({}), at("a"), { session: session({ role }), preferences: { audience } });
  await reads("Text of a");
  expect(screen.queryByRole("button", { name: "Seite endgültig entfernen" }) !== null).toBe(
    offered,
  );
});

test("a mistake is reported about the system, with the page named in the text; that alone is no report", async () => {
  const sent: unknown[] = [];
  const api = server({});
  const routes = async (request: ApiRequest) => {
    if (request.method === "POST" && request.url.endsWith("/reader-reports")) {
      sent.push(request.body);
      return new Response(null, { status: 204 });
    }
    return api.routes(request);
  };
  const { user } = await open({ ...api, routes });
  await reads("Text of a");
  await user.click(screen.getByRole("button", { name: "Stimmt nicht oder fehlt?" }));
  const dialog = within(await screen.findByRole("dialog"));
  const text = dialog.getByRole<HTMLTextAreaElement>("textbox");
  const given = `Seite „Page a“ der Wissensquelle „Hersteller-Wiki“\n${window.location.origin}${at("a")}\n\n`;
  expect(text.value).toBe(given);
  const [kind] = dialog.getAllByRole("radio");
  if (kind === undefined) throw new Error("no kind");
  await user.click(kind);
  const send = dialog.getByRole<HTMLButtonElement>("button", { name: /senden/i });
  expect(send.disabled).toBe(true);
  await user.click(text);
  await user.paste("Der Knopf heißt anders.");
  await user.click(send);
  await waitFor(() => expect(sent).toHaveLength(1));
  expect(sent[0]).toMatchObject({
    element: "element:erp",
    text: `${given}Der Knopf heißt anders.`,
  });
});

test.each([
  ["a snapshot", "snapshot/alt", "element:erp"],
  ["a version without the system", "main", "element:weg"],
])("%s has no button to report a page", async (_, ref, element) => {
  await open(
    server({ source: source({}, element) }),
    at("a").replace("/r/main", `/r/${encodeURIComponent(ref)}`),
  );
  await reads("Text of a");
  expect(screen.queryByRole("button", { name: "Stimmt nicht oder fehlt?" })).toBeNull();
});

test("taking a page out for good asks first, says when it failed, and leaves for the source", async () => {
  const api = server({
    pages: [page("a"), page("b")],
    levels: { top: [[row("a"), row("b")]] },
  });
  const { user, router } = await open(api, at("a"), {
    session: session({ role: "expert" }),
    preferences: { audience: "expert" },
  });
  api.failing.add(`DELETE /pages/${key("a")}`);
  await user.click(screen.getByRole("button", { name: "Seite endgültig entfernen" }));
  const dialog = within(await screen.findByRole("dialog"));
  expect(
    dialog.getByText(/aus allen Wissensquellen dieses Systems und seiner Module/),
  ).toBeDefined();
  await user.click(dialog.getByRole("button", { name: "Seite endgültig entfernen" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("konnte nicht entfernt werden");
  // The page is known to be gone long before the tree is there again.
  const tree = Promise.withResolvers<void>();
  api.slow.tree = tree.promise;
  await user.click(dialog.getByRole("button", { name: "Seite endgültig entfernen" }));
  const note = await screen.findByText("Die Seite wurde endgültig entfernt.");
  expect(router.state.location.pathname).toBe(HOME);
  await waitFor(() => expect(document.activeElement?.contains(note)).toBe(true));
  expect(screen.queryByText("Text of a")).toBeNull();
  tree.resolve();
  // It was about that moment: after another page it does not come back.
  await user.click(
    await within(document.querySelector("nav[data-knowledge-tree]") as HTMLElement).findByRole(
      "link",
      { name: "Page b" },
    ),
  );
  await reads("Text of b");
  await user.click(screen.getByRole("link", { name: "Hersteller-Wiki" }));
  await reads("Wählen Sie eine Seite im Inhaltsverzeichnis.");
  expect(screen.queryByText("Die Seite wurde endgültig entfernt.")).toBeNull();
});
