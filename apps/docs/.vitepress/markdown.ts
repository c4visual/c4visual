import { readFileSync } from "node:fs";
import { posix } from "node:path";
import type { MarkdownRenderer } from "vitepress";
import { plainCodeLanguages } from "./code-languages.ts";
import { PAGES } from "./structure.ts";

/** Where the repository's files are on GitHub: the target of a link that leaves the site. */
export const REPOSITORY = "https://github.com/c4visual/c4visual";

/**
 * The docs/ entries that are not part of the site: the repository's docs index and the
 * contributors' records (ADRs, architecture, design, process, product). Links to them, and to any
 * file outside docs/, open the file on GitHub.
 */
export const INTERNAL = [
  "README.md",
  "adr",
  "architecture",
  "assets",
  "design",
  "process",
  "product",
];

const internal = (path: string) =>
  INTERNAL.some((entry) => path === entry || path.startsWith(`${entry}/`));

/**
 * GitHub's heading anchor (the rule scripts/docs.test.mjs checks the links with): lower case,
 * punctuation dropped, each space a hyphen; a repeated heading gets `-1`, `-2` (markdown-it-anchor
 * counts the same way). The pages keep the anchors they have on GitHub, and the app's help links
 * work on both.
 */
export function slugify(heading: string): string {
  return heading
    .replace(/[`*]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** The files a page offers to download: VitePress serves docs/public/ at the site's root. */
const DOWNLOADS = "public/files/";

/**
 * The repository path a relative link of `page` (a path below docs/) leads to, as a GitHub URL,
 * when the target is not a page of the site: a file outside docs/, an internal record, a folder or
 * a file that is no Markdown page and no download. `undefined` for a link the site resolves itself.
 */
export function repositoryLink(page: string, href: string): string | undefined {
  if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("/")) return;
  const hash = href.indexOf("#");
  const path = hash === -1 ? href : href.slice(0, hash);
  if (path === "") return;
  const target = posix.normalize(posix.join(posix.dirname(page), decodeURI(path)));
  if (!target.startsWith("../") && !internal(target) && target.endsWith(".md")) return;
  if (target.startsWith(DOWNLOADS)) return;
  const file = posix.normalize(`docs/${target}`);
  const kind = path.endsWith("/") || !/\.[a-z0-9]+$/i.test(file) ? "tree" : "blob";
  return `${REPOSITORY}/${kind}/main/${encodeURI(file)}${hash === -1 ? "" : href.slice(hash)}`;
}

const SITE_PAGES = new Map(PAGES.map((page) => [`${page.path}.md`, page]));

/**
 * The English page that `page` shows in the German site's frame (`de/model/concepts.md` →
 * `model/concepts.md`, docs/de/[part]/[page].md), or `undefined` for any other page.
 */
export function englishSource(page: string): string | undefined {
  if (!page.startsWith("de/")) return;
  return SITE_PAGES.get(page.slice("de/".length))?.german === false
    ? page.slice("de/".length)
    : undefined;
}

/** The heading anchors of a page's Markdown, in order, as the site and GitHub build them. */
export function headingAnchors(text: string): string[] {
  const body = text
    .replace(/^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[^\n]*$|(?![\s\S]))/gm, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  const seen = new Map<string, number>();
  return [...body.matchAll(/^ {0,3}#{1,6}[ \t]+(.*?)[ \t]*$/gm)].map(([, heading]) => {
    const slug = slugify(heading ?? "");
    const count = seen.get(slug) ?? 0;
    seen.set(slug, count + 1);
    return count === 0 ? slug : `${slug}-${count}`;
  });
}

const DOCS_DIR = new URL("../../../docs/", import.meta.url);
const anchorMaps = new Map<string, ReadonlyMap<string, string>>();

/**
 * The German page's anchor for `anchor` of the translated page `path` (`operate/install.md`): a
 * German page has its English page's sections (scripts/guides.test.mjs), so the n-th heading of one
 * is the n-th of the other. `undefined` when the page has no German version or no such heading.
 */
export function germanAnchor(path: string, anchor: string): string | undefined {
  if (SITE_PAGES.get(path)?.german !== true) return;
  let map = anchorMaps.get(path);
  if (map === undefined) {
    const en = headingAnchors(readFileSync(new URL(path, DOCS_DIR), "utf8"));
    const de = headingAnchors(readFileSync(new URL(`de/${path}`, DOCS_DIR), "utf8"));
    map = new Map(en.length === de.length ? en.map((slug, i) => [slug, de[i] ?? slug]) : []);
    anchorMaps.set(path, map);
  }
  return map.get(decodeURIComponent(anchor));
}

/**
 * Where a relative link of `page` leads on the site, or `undefined` to keep it. The pages are
 * written for GitHub; on the site
 * - a link that leaves the site opens the file on GitHub ({@link repositoryLink});
 * - a link to a file in docs/public/files/ downloads it from the site;
 * - a German-frame page's links resolve against its English page ({@link englishSource}) and lead
 *   to the German version of a translated page, at its German section ({@link germanAnchor});
 * - from any German page, a link to an English-only page opens its German-frame page,
 * so the reader stays in the German site. `source` is the page the link is written for: the page
 * itself, a German-frame page's English page, or the changelog's English page ({@link changelogLink}).
 */
export function siteLink(
  page: string,
  href: string,
  source = englishSource(page) ?? page,
): string | undefined {
  const external = repositoryLink(source, href);
  if (external !== undefined) return external;
  if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("/")) return;
  const hash = href.indexOf("#");
  const path = hash === -1 ? href : href.slice(0, hash);
  let anchor = hash === -1 ? "" : href.slice(hash);
  if (path === "") return;
  let target = posix.normalize(posix.join(posix.dirname(source), decodeURI(path)));
  // VitePress puts the site's base before a path from the root.
  if (target.startsWith(DOWNLOADS)) return `/${encodeURI(target.slice("public/".length))}`;
  const linked = SITE_PAGES.get(target);
  if (page.startsWith("de/") && linked !== undefined) {
    if (!linked.german) target = `de/${target}`;
    else if (source !== page) {
      const german = anchor === "" ? "" : germanAnchor(target, anchor.slice(1));
      if (german !== undefined) {
        target = `de/${target}`;
        anchor = german === "" ? "" : `#${german}`;
      }
    }
  }
  const result = encodeURI(posix.relative(posix.dirname(page), target)) + anchor;
  return result === href ? undefined : result;
}

/**
 * The line after which a page shows the repository's CHANGELOG.md (docs/operate/changelog.md and
 * its German page): VitePress includes the file below it (`<!--@include: ../../CHANGELOG.md-->`),
 * and {@link configureMarkdown} keeps its releases and rebases its links. CHANGELOG.md stays the one
 * source: the release workflow copies a version's section from it into the GitHub release.
 */
export const CHANGELOG_MARKER = "<!-- c4v:changelog -->";

/**
 * Where a link of the repository's CHANGELOG.md (relative to the repository root:
 * `docs/operate/install.md#upgrade`, `SECURITY.md`) leads on the changelog page `page`: a site page
 * by its relative link, on the German page its German version at its German section, any other
 * file on GitHub ({@link siteLink}).
 */
export function changelogLink(page: string, href: string): string {
  if (/^[a-z][a-z\d+.-]*:/i.test(href) || href.startsWith("#") || href.startsWith("/")) return href;
  const hash = href.indexOf("#");
  const path = hash === -1 ? href : href.slice(0, hash);
  if (path === "") return href;
  // The English page the German one translates: the links are written for it.
  const source = page.startsWith("de/") ? page.slice("de/".length) : page;
  const target = posix.normalize(decodeURI(path));
  const local =
    encodeURI(posix.relative(posix.dirname(`docs/${source}`), target)) +
    (hash === -1 ? "" : href.slice(hash));
  return siteLink(page, local, source) ?? local;
}

/**
 * The tokens of the included CHANGELOG.md, as the changelog page shows them: from its first
 * release section (`## Unreleased`, `## [0.2.0] - …`) on, without an empty section and without
 * HTML comments (the release template), each link rebased ({@link changelogLink}) and marked as
 * done. The title and the contributors' introduction before the first section stay on GitHub.
 */
export function changelogTokens<T extends ChangelogToken>(page: string, tokens: T[]): T[] {
  const first = tokens.findIndex((token) => token.type === "heading_open" && token.tag === "h2");
  if (first === -1) return [];
  const kept = tokens
    .slice(first)
    .filter(
      (token) => !(token.type === "html_block" && token.content.trimStart().startsWith("<!--")),
    );
  // A section heading (open, inline, close) followed by the next one or the end has no entries.
  const empty = (i: number) =>
    kept[i]?.type === "heading_open" &&
    kept[i]?.tag === "h2" &&
    (kept[i + 3] === undefined ||
      (kept[i + 3]?.type === "heading_open" && kept[i + 3]?.tag === "h2"));
  const releases = kept.filter((_, i) => ![0, 1, 2].some((back) => empty(i - back)));
  for (const block of releases)
    for (const token of block.children ?? []) {
      if (token.type !== "link_open") continue;
      token.attrSet("href", changelogLink(page, token.attrGet("href") ?? ""));
      token.meta = { ...token.meta, changelog: true };
    }
  return releases;
}

/** The parts of a markdown-it token that {@link changelogTokens} reads and writes. */
export interface ChangelogToken {
  type: string;
  tag: string;
  content: string;
  children: ChangelogToken[] | null;
  meta: Record<string, unknown> | null;
  attrGet(name: string): string | null;
  attrSet(name: string, value: string): void;
}

/** HTML elements a page may write itself; any other `<word>` in the text is shown as text. */
const ELEMENTS =
  /^<\/?(?:a|br|kbd|span|div|p|img|details|summary|sup|sub|code|em|strong|ul|ol|li|h[1-6]|figure|figcaption|table|thead|tbody|tr|th|td)(?=[\s>/])/i;

/**
 * Inline code that may wrap after `_ . / | -` and nowhere else (`<wbr>`), so a long name such
 * as `C4V_PUBLIC_DEMO_ADMIN_LOGIN` fits a table column without breaking inside a word.
 */
export function breakableCode(html: string): string {
  return html.replace(
    /^(<code[^>]*>)([\s\S]*)(<\/code>)$/,
    (_, open: string, text: string, close: string) =>
      `${open}${text.replace(/([_./|-])(?=[^_./|-])/g, "$1<wbr>")}${close}`,
  );
}

/**
 * The site's Markdown on top of VitePress's:
 * - a relative link leads where {@link siteLink} says;
 * - after {@link CHANGELOG_MARKER}, the included CHANGELOG.md shows its releases
 *   ({@link changelogTokens});
 * - `<name>` placeholders in the text stay text, and `{{` is no Vue interpolation: the pages are
 *   written for GitHub, where both are plain text;
 * - inline code may wrap at its separators ({@link breakableCode});
 * - a code block in a language without colours is plain text ({@link plainCodeLanguages});
 * - `![alt](src "Caption")` alone in a paragraph becomes a `<figure>` with a `<figcaption>`.
 */
export function configureMarkdown(md: MarkdownRenderer): void {
  plainCodeLanguages(md);
  for (const rule of ["html_inline", "html_block"] as const) {
    const render = md.renderer.rules[rule];
    if (render === undefined) throw new Error(`markdown-it has no ${rule} rule`);
    md.renderer.rules[rule] = (tokens, index, options, env, self) => {
      // Only a tag can be a placeholder: entities and comments (the heading anchors' symbol)
      // stay as they are.
      const content = tokens[index]?.content ?? "";
      const tag = /^<\/?[A-Za-z]/.test(content);
      return !tag || ELEMENTS.test(content)
        ? render(tokens, index, options, env, self)
        : md.utils.escapeHtml(content);
    };
  }
  for (const rule of ["code_inline", "text"] as const) {
    const render = md.renderer.rules[rule];
    if (render === undefined) throw new Error(`markdown-it has no ${rule} rule`);
    md.renderer.rules[rule] = (...args) => {
      const html = render(...args).replaceAll("{{", "&#123;&#123;");
      return rule === "code_inline" ? breakableCode(html) : html;
    };
  }
  md.core.ruler.push("c4v_changelog", (state) => {
    const marker = state.tokens.findIndex(
      (token) => token.type === "html_block" && token.content.trim() === CHANGELOG_MARKER,
    );
    if (marker === -1) return;
    const page = String(state.env.relativePath ?? "");
    state.tokens = [
      ...state.tokens.slice(0, marker),
      ...changelogTokens(page, state.tokens.slice(marker + 1)),
    ];
  });
  md.core.ruler.push("c4v_repository_links", (state) => {
    const page = String(state.env.relativePath ?? "");
    for (const block of state.tokens)
      for (const token of block.children ?? []) {
        if (token.type !== "link_open" || token.meta?.changelog === true) continue;
        const target = siteLink(page, token.attrGet("href") ?? "");
        if (target !== undefined) token.attrSet("href", target);
      }
  });
  md.core.ruler.push("c4v_figure", (state) => {
    const tokens = state.tokens;
    for (let i = 0; i < tokens.length - 2; i++) {
      const open = tokens[i];
      const inline = tokens[i + 1];
      const close = tokens[i + 2];
      if (open?.type !== "paragraph_open" || inline?.type !== "inline") continue;
      if (close?.type !== "paragraph_close") continue;
      const children = inline.children ?? [];
      const image = children[0];
      if (children.length !== 1 || image?.type !== "image") continue;
      const title = image.attrGet("title");
      if (!title) continue;
      image.attrs = (image.attrs ?? []).filter(([name]) => name !== "title");
      image.attrSet("loading", "lazy");
      open.tag = "figure";
      close.tag = "figure";
      const caption = new state.Token("html_inline", "", 0);
      caption.content = `<figcaption>${md.utils.escapeHtml(title)}</figcaption>`;
      children.push(caption);
    }
  });
}
