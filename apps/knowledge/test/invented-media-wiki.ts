import type { Answer } from "./invented-site";

// A MediaWiki that does not exist, as far as a reader asks it: its articles as pages and over its interface. Built after the documentation of the interface; no word of it is
// from a real wiki.

export interface InventedArticle {
  readonly id: number;
  readonly title: string;
  readonly nameSpace?: number;
  readonly revision?: number;
  readonly language?: string;
  readonly html?: string;
  /** It only leads to this title. */
  readonly redirect?: string;
  /** Names of the files it shows. */
  readonly files?: readonly string[];
}

export interface InventedFile {
  /** `Maske_1.png`. */
  readonly name: string;
  /** What the wiki says about it, by the names of the interface; without any the interface gives an empty list. */
  readonly about?: Readonly<Record<string, unknown>>;
  /** In a common store on another host. */
  readonly store?: string;
  /** Instead of the address where it lies. */
  readonly liesAt?: string;
  /** Default: its name. */
  readonly bytes?: Buffer;
}

/** How an article shows a file: small, and with a link to its page. */
export const shows = (name: string, store = "") =>
  `<span typeof="mw:File"><a href="/wiki/Datei:${name}"><img src="${store === "" ? "" : `//${store}`}/images/thumb/a/ab/${name}/300px-${name}" alt="Maske" width="300" height="200"></a></span>`;

export interface InventedMediaWiki {
  readonly host?: string;
  readonly articles: readonly InventedArticle[];
  /** Entries of one answer. */
  readonly atOnce?: number;
  readonly articlePath?: string;
  readonly licence?: { readonly url: string; readonly text: string };
  readonly files?: readonly InventedFile[];
}

const NAME_SPACES = [
  [-1, "Spezial"],
  [0, "", true],
  [1, "Diskussion"],
  [2, "Benutzer"],
  [4, "Hilfewiki", false],
  [6, "Datei"],
  [10, "Vorlage"],
  [12, "Hilfe", false],
  [14, "Kategorie"],
  [100, "Handbuch", true],
  [101, "Handbuch Diskussion"],
  [828, "Modul"],
] as const;

export const API = "/w/api.php";

/** Answers a request by its path; `undefined` when the wiki does not know it. */
export function inventedMediaWiki({
  host = "wiki.example.com",
  articles,
  atOnce = 500,
  articlePath = "/wiki/$1",
  licence = { url: "https://licence.example.com/by-sa", text: "CC BY-SA 4.0" },
  files = [],
}: InventedMediaWiki) {
  const origin = `https://${host}`;
  const nameOf = (title: string) => title.replaceAll(" ", "_");
  const byTitle = (title: string) => {
    const name = nameOf(title);
    // The first letter counts as a capital one.
    const own = name.slice(0, 1).toUpperCase() + name.slice(1);
    return articles.find((article) => nameOf(article.title) === own);
  };
  const say = (value: object): Answer => ({
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify(value),
  });
  const fails = (code: string) => say({ error: { code, info: "…" } });

  const api = (asked: URLSearchParams): Answer => {
    if (asked.get("format") !== "json" || asked.get("formatversion") !== "2")
      return { body: "<!doctype html><title>API help</title>" };
    if (asked.get("action") === "parse") {
      const article = articles.find(({ id }) => id === Number(asked.get("pageid")));
      if (article === undefined || article.redirect !== undefined) return fails("nosuchpageid");
      const { id, title, revision = 1, html = `<p>${title}</p>` } = article;
      return say({
        parse: {
          ...{ title, pageid: id, revid: revision },
          text: `<div class="mw-content-ltr mw-parser-output" lang="de" dir="ltr">${html}</div>`,
        },
      });
    }
    if (asked.get("meta")?.split("|").includes("siteinfo"))
      return say({
        batchcomplete: true,
        query: {
          general: {
            ...{ mainpage: "Hauptseite", sitename: "Hilfewiki", generator: "MediaWiki 1.43.0" },
            ...{ server: `//${host}`, articlepath: articlePath, lang: "de", case: "first-letter" },
          },
          namespaces: Object.fromEntries(
            NAME_SPACES.map(([id, name, content = false]) => [id, { id, name, content }]),
          ),
          rightsinfo: licence,
          repos: [
            { name: "local", url: "/images", thumbUrl: "/images/thumb" },
            ...[...new Set(files.flatMap(({ store }) => store ?? []))].map((store) => ({
              ...{ name: "shared", url: `//${store}/images`, thumbUrl: `//${store}/images/thumb` },
            })),
          ],
        },
      });
    if (asked.get("generator") === "images") {
      const article = articles.find(({ id }) => id === Number(asked.get("pageids")));
      const names = article?.files ?? [];
      const at = Number(asked.get("gimcontinue") ?? 0);
      const shown = names.slice(at, at + atOnce);
      const pages = shown.map((name) => {
        const title = `Datei:${name.replaceAll("_", " ")}`;
        const file = files.find((one) => one.name === name);
        if (file === undefined) return { ns: 6, title, missing: true };
        const { about, store = "" } = file;
        const from = store === "" ? origin : `https://${store}`;
        const written = encodeURIComponent(name);
        const value = Object.entries(about ?? {}).map(([key, one]) => [key, { value: one }]);
        return {
          ...{ ns: 6, title, imagerepository: store === "" ? "local" : "shared" },
          imageinfo: [
            {
              thumburl: file.liesAt ?? `${from}/images/thumb/a/ab/${written}/1280px-${written}`,
              url: `${from}/images/a/ab/${written}`,
              descriptionurl: `${from}/wiki/Datei:${written}`,
              extmetadata: about === undefined ? [] : Object.fromEntries(value),
            },
          ],
        };
      });
      return say({
        ...(at + atOnce < names.length
          ? { continue: { gimcontinue: String(at + atOnce), continue: "gimcontinue||" } }
          : {}),
        ...(pages.length === 0 ? {} : { query: { pages } }),
      });
    }
    const titles = asked.get("titles")?.split("|");
    if (titles !== undefined) {
      // Too many titles, and an address too long for a server.
      if (titles.length > 50 || asked.toString().length > 8000) return fails("toomanyvalues");
      return say({
        query: {
          pages: titles.map((asks) => {
            const name = nameOf(asks.replace(/^File:/, ""));
            const title = `Datei:${name.replaceAll("_", " ")}`;
            const file = files.find((one) => one.name === name);
            if (file === undefined) return { ns: 6, title, missing: true };
            const value = Object.entries(file.about ?? {}).map(([key, one]) => [
              key,
              { value: one },
            ]);
            const extmetadata = file.about === undefined ? [] : Object.fromEntries(value);
            return { ns: 6, title, imageinfo: [{ extmetadata }] };
          }),
        },
      });
    }
    // As the real one answers it.
    if (asked.get("gapfilterredir") !== "nonredirects") return fails("params");
    const nameSpace = Number(asked.get("gapnamespace"));
    const all = articles
      .filter((one) => (one.nameSpace ?? 0) === nameSpace)
      .filter((one) => one.redirect === undefined)
      .sort((a, b) => (a.title < b.title ? -1 : 1));
    const from = all.findIndex(({ title }) => title >= (asked.get("gapcontinue") ?? ""));
    const part = from < 0 ? [] : all.slice(from, from + atOnce);
    const next = from < 0 ? undefined : all[from + atOnce];
    return say({
      ...(next ? { continue: { gapcontinue: next.title, continue: "gapcontinue||" } } : {}),
      ...(part.length === 0
        ? {}
        : {
            query: {
              pages: part.map(({ id, title, revision = 1, language = "de" }) => {
                const redirects = articles.filter(({ redirect }) => redirect === title);
                return {
                  ...{
                    pageid: id,
                    ns: nameSpace,
                    title,
                    pagelanguage: language,
                    lastrevid: revision,
                  },
                  ...(redirects.length === 0
                    ? {}
                    : { redirects: redirects.map((one) => ({ ns: nameSpace, title: one.title })) }),
                };
              }),
            },
          }),
    });
  };

  const page = (title: string): Answer | undefined => {
    const found = byTitle(title);
    const article = found?.redirect === undefined ? found : byTitle(found.redirect);
    if (article === undefined) return undefined;
    const { id, title: name, nameSpace = 0, revision = 1, language = "de" } = article;
    const { html = `<p>${name}</p>` } = article;
    const settings = {
      ...{ wgNamespaceNumber: nameSpace, wgPageName: nameOf(name), wgArticleId: id },
      ...{ wgRevisionId: revision, wgPageContentLanguage: language },
    };
    return {
      body: `<!DOCTYPE html><html lang="de"><head><meta charset="UTF-8"><title>${name} – Hilfewiki</title>
<script>RLCONF=${JSON.stringify(settings)};</script><meta name="generator" content="MediaWiki 1.43.0">
<link rel="EditURI" type="application/rsd+xml" href="//${host}${API}?action=rsd"></head>
<body class="ns-${nameSpace}"><h1 id="firstHeading">${name}</h1><div class="mw-parser-output">${html}</div>
<nav><a href="/wiki/Spezial:Letzte_%C3%84nderungen">Letzte Änderungen</a></nav></body></html>`,
    };
  };

  return (url: string): Answer | undefined => {
    const { pathname, searchParams } = new URL(url, origin);
    if (pathname === API) return api(searchParams);
    const [, written] = /^\/images\/thumb\/a\/ab\/([^/]+)\/\d+px-[^/]+$/.exec(pathname) ?? [];
    if (written !== undefined) {
      const name = decodeURIComponent(written);
      const { bytes = name } = files.find((one) => one.name === name) ?? {};
      return { headers: { "content-type": "image/png" }, body: bytes };
    }
    const [before = ""] = articlePath.split("$1");
    if (!before.includes("?") && pathname.startsWith(before))
      return page(decodeURIComponent(pathname.slice(before.length)));
    const title = searchParams.get("title");
    return pathname === "/w/index.php" && title !== null ? page(title) : undefined;
  };
}
