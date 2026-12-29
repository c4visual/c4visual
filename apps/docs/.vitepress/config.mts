import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMarkdownRenderer,
  type DefaultTheme,
  defineConfigWithTheme,
  type MarkdownOptions,
  type Plugin,
} from "vitepress";
import { fontLicenseGuard } from "../../web/vite-plugins/font-license-guard.ts";
import { sameOriginFonts } from "../../web/vite-plugins/same-origin-fonts.ts";
import { siteFiles, writeManifest } from "./build.ts";
import { developmentNote } from "./development-note.ts";
import { configureMarkdown, INTERNAL, REPOSITORY, slugify } from "./markdown.ts";
import { checkGermanSearch, germanFrameSections, type SearchSection } from "./search.ts";
import { PARTS } from "./structure.ts";

const file = (path: string) => fileURLToPath(new URL(path, import.meta.url));
/** The repository root, and docs/, which holds the pages (VitePress's `srcDir`). */
const REPO = file("../../../");
const DOCS = file("../../../docs/");

/**
 * Where the site lives: `/` on GitHub Pages, `/help/` in the app (the Docker image builds it with
 * `C4V_DOCS_BASE=/help/`).
 */
// `pnpm dev` serves under /help/, where the web dev server proxies the app's help links.
const base =
  process.env.C4V_DOCS_BASE ?? (process.env.npm_lifecycle_event === "dev" ? "/help/" : "/");

// A `.docx` is a file to download (docs/public/files), no page: neither the check for dead links nor the
// router in the browser may take it for one.
Object.assign(process.env, { VITE_EXTRA_EXTENSIONS: "docx" });

// The wordmark: „C4“ in the brand-mark colour, „visual“ in the text colour (as apps/web's Wordmark).
const wordmark =
  '<span class="c4v-wordmark" aria-label="C4visual"><span class="c4v-wordmark-c4">C4</span>visual</span>';

function sidebar(locale: "en" | "de"): DefaultTheme.SidebarItem[] {
  return PARTS.map((part) => ({
    text: part[locale],
    collapsed: part.collapsed,
    items: part.pages.map((page) => ({
      text: page[locale],
      link: locale === "de" ? `/de/${page.path}` : `/${page.path}`,
    })),
  }));
}

function nav(locale: "en" | "de"): DefaultTheme.NavItem[] {
  return PARTS.map((part) => {
    const first = part.pages[0];
    if (first === undefined) throw new Error(`The part ${part.en} has no page`);
    return {
      text: part[locale],
      link: locale === "de" ? `/de/${first.path}` : `/${first.path}`,
      activeMatch: locale === "de" ? `^/de/${part.folder}/` : `^/${part.folder}/`,
    };
  });
}

/** The `.c4v` language of the code examples, from the grammar the DSL package generates. */
const c4v: NonNullable<MarkdownOptions["languages"]>[number] = {
  ...JSON.parse(
    readFileSync(file("../../../packages/dsl/src/generated/c4visual.tmLanguage.json"), "utf8"),
  ),
  name: "c4v",
};

const markdown: MarkdownOptions = {
  theme: { light: "github-light", dark: "github-dark-dimmed" },
  anchor: { slugify },
  headers: { slugify },
  languages: [c4v],
  config: configureMarkdown,
};

const editLink = (text: string) => ({ pattern: `${REPOSITORY}/edit/main/docs/:path`, text });

/** The default theme's settings and the note of the public site (theme/index.ts shows it). */
type ThemeConfig = DefaultTheme.Config & { readonly developmentNote?: string | undefined };

export default defineConfigWithTheme<ThemeConfig>({
  title: "C4visual",
  description:
    "One living map of your company's systems, processes and master data, kept current by the departments themselves.",
  srcDir: DOCS,
  srcExclude: INTERNAL.map((entry) => (entry.endsWith(".md") ? entry : `${entry}/**`)),
  outDir: "dist/site",
  base,
  cleanUrls: true,
  // The pages' metadata as a script file instead of an inline script: the CSP allows only the two
  // fixed inline scripts by hash (apps/server/src/web/security-headers.ts).
  metaChunk: true,
  lastUpdated: false,
  // Light, dark or the system's, stored as `vitepress-theme-appearance`; the app sets it to its
  // own theme on the same origin, so the help opens in the app's theme.
  appearance: true,
  head: [["link", { rel: "icon", type: "image/svg+xml", href: `${base}favicon.svg` }]],
  markdown,
  vite: {
    plugins: [
      // The pages live outside this package (docs/), and pnpm links vue and vitepress only here:
      // their imports in a compiled page resolve from this file.
      {
        name: "c4visual-docs:resolve-from-site",
        enforce: "pre",
        resolveId(id, importer, options) {
          if (importer === undefined || !/^(?:vue|vitepress)(?:\/|$)/.test(id)) return null;
          if (!resolve(importer.split("?")[0] ?? "").startsWith(DOCS)) return null;
          return this.resolve(id, fileURLToPath(import.meta.url), { ...options, skipSelf: true });
        },
      },
      siteFiles({
        favicon: file("../../web/public/favicon.svg"),
        modules: file("../dist/modules.json"),
        root: REPO,
      }),
      // The web app’s build guards (ADR-0019), typed for its Vite: the hooks they use are the same.
      sameOriginFonts() as unknown as Plugin,
      fontLicenseGuard() as unknown as Plugin,
    ],
  },
  // A German-frame page (docs/de/[part]/[page].md) is its English page's text: its edit link opens
  // that page.
  transformPageData(page) {
    const source = page.params?.source;
    if (typeof source === "string") page.filePath = `${source}.md`;
  },
  buildEnd: (site) => {
    checkGermanSearch(site.outDir);
    writeManifest(site.outDir);
  },
  locales: {
    root: {
      label: "English",
      lang: "en",
      themeConfig: {
        developmentNote: developmentNote(base, "en"),
        nav: nav("en"),
        sidebar: sidebar("en"),
        outline: { level: [2, 3], label: "On this page" },
        docFooter: { prev: "Previous", next: "Next" },
        editLink: editLink("Edit this page on GitHub"),
      },
    },
    de: {
      label: "Deutsch",
      lang: "de",
      link: "/de/",
      themeConfig: {
        developmentNote: developmentNote(base, "de"),
        nav: nav("de"),
        sidebar: sidebar("de"),
        outline: { level: [2, 3], label: "Auf dieser Seite" },
        docFooter: { prev: "Zurück", next: "Weiter" },
        returnToTopLabel: "Nach oben",
        sidebarMenuLabel: "Menü",
        darkModeSwitchLabel: "Darstellung",
        lightModeSwitchTitle: "Helles Design",
        darkModeSwitchTitle: "Dunkles Design",
        langMenuLabel: "Sprache",
        notFound: {
          title: "Seite nicht gefunden",
          quote: "Diese Seite gibt es nicht, oder sie ist umgezogen.",
          linkText: "Zur Startseite",
          linkLabel: "Zur Startseite",
        },
        editLink: editLink("Diese Seite auf GitHub bearbeiten"),
      },
    },
  },
  themeConfig: {
    siteTitle: wordmark,
    // The language switch leads to the other locale's home: not every page has a German version.
    i18nRouting: false,
    socialLinks: [{ icon: "github", link: REPOSITORY, ariaLabel: "C4visual on GitHub" }],
    search: {
      provider: "local",
      options: {
        detailedView: true,
        miniSearch: {
          // `undefined` leaves a page to VitePress, which its types do not say. VitePress keeps one
          // renderer: this is the one it indexes the other pages with.
          _splitIntoSections: (path) =>
            germanFrameSections(DOCS, path, () =>
              createMarkdownRenderer(DOCS, markdown, base),
            ) as Promise<SearchSection[]>,
        },
        locales: {
          de: {
            translations: {
              button: { buttonText: "Suchen", buttonAriaLabel: "Suchen" },
              modal: {
                displayDetails: "Details anzeigen",
                resetButtonTitle: "Suche zurücksetzen",
                backButtonTitle: "Suche schließen",
                noResultsText: "Keine Treffer für",
                footer: {
                  selectText: "auswählen",
                  navigateText: "wechseln",
                  closeText: "schließen",
                },
              },
            },
          },
        },
      },
    },
    footer: {
      message: "MIT licensed · self-hosted · no telemetry",
      copyright: "C4visual",
    },
  },
});
