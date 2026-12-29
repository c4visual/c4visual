import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
import { cleanForeignText } from "@c4visual/markdown";
import { checkMarkdown, MAX_PARTS } from "@c4visual/markdown/parse";
import { parse } from "parse5";
import { absolute, addressesIn, type Places, pageOf, placed } from "./addresses";
import { decodeHtml } from "./decode";
import {
  attribute,
  type Element,
  elementsBelow,
  hasTextBelow,
  isElement,
  outermost,
  type Parent,
  relOf,
  textBelow,
} from "./dom";
import { HtmlRefused } from "./refused";
import { type HtmlLostCode, isMarkedText } from "./rules";
import { isGone, showsText } from "./style";
import { isPageText, lookAt, oneLine, seenElements, seenText, TextReader } from "./text";
import type { Block, Inline } from "./tree";
import { writeBlocks } from "./write";

// Reads one HTML page from outside into Markdown of the closed subset (#661, #662). The page is hostile: call this in a process that can be ended. It
// knows no network and follows nothing.

export interface HtmlOptions extends Places {
  /** The address the page was read from; links are read against it. */
  readonly address: string;
  /** The alphabet its server named. */
  readonly charset?: string | undefined;
}

export interface HtmlPage {
  /** Never empty. */
  readonly title: string;
  readonly text: string;
  /** Where the text leads by `http` and `https`, each address once and without the place on that page. */
  readonly links: readonly string[];
  /** The pictures of the text, also those that are left out because `pictures` does not name them. */
  readonly pictures: readonly string[];
  readonly lost: readonly { readonly code: HtmlLostCode; readonly count: number }[];
  readonly head: HtmlHead;
  /** Where the whole page leads, its menus too, for a reader that goes from page to page: no link nobody sees and none marked `nofollow`. */
  readonly leadsTo: readonly string[];
}

/** What the page says about itself; each text shortened. */
export interface HtmlHead {
  readonly language?: string;
  readonly canonical?: string;
  /** `rel="license"`, wherever it stands. */
  readonly licences: readonly string[];
  /** What {@link META} names, by the name in small letters. */
  readonly meta: Readonly<Record<string, readonly string[]>>;
  /** Of a page made by MediaWiki. */
  readonly mediaWiki?: MediaWikiHead;
}

/** What a MediaWiki says about a page in the first lines of its HTML, for its own programs. */
export interface MediaWikiHead {
  /** Where its interface is, without what is asked of it. */
  readonly interface?: string;
  /** The title as it stands in addresses, `Bestellung_anlegen`. */
  readonly pageName?: string;
  readonly pageId?: number;
  readonly revision?: number;
  readonly nameSpace?: number;
  /** Of this article, `de` or `pt-br`. */
  readonly language?: string;
}

/** As deep as browsers nest what they show. */
const MAX_NESTING = 512;
const MAX_LEADS = 20_000;
/** What `meta` elements say to a reader of this kind, and the program that made the page. */
const META = new Set(["robots", "c4visual", "tdm-reservation", "tdm-policy", "generator"]);

/** @throws HtmlRefused */
export function readHtml(bytes: Uint8Array, options: HtmlOptions): HtmlPage {
  const document = parse(decodeHtml(bytes, options.charset));
  requireNesting(document);
  const base = baseOf(document, options.address);
  const reader = new TextReader(base);
  const { title, blocks } = titled(reader.read(contentOf(document)), document, options.address);
  const text = cleanForeignText(writeBlocks(placed(blocks, options)));
  if (Buffer.byteLength(text) > KNOWLEDGE_BATCH_LIMITS.text) throw new HtmlRefused("size");
  // What the server would refuse is found here, so that it costs this page and not the whole batch.
  const { problems } = checkMarkdown(text, { maxParts: MAX_PARTS, pageLinks: true });
  if (problems.length > 0)
    throw new HtmlRefused(problems.some(({ code }) => code === "parts") ? "parts" : "subset");
  return {
    title,
    text,
    ...addressesIn(blocks),
    lost: [...reader.lost]
      .map(([code, count]) => ({ code, count }))
      .sort((a, b) => (a.code < b.code ? -1 : 1)),
    head: headOf(document, base),
    leadsTo: leadsTo(document, base),
  };
}

function requireNesting(document: Parent): void {
  const open: [Parent, number][] = [[document, 0]];
  for (let next = open.pop(); next !== undefined; next = open.pop()) {
    const [parent, depth] = next;
    if (depth > MAX_NESTING) throw new HtmlRefused("nesting");
    for (const node of parent.childNodes) if (isElement(node)) open.push([node, depth + 1]);
  }
}

function first(from: Parent, is: (element: Element) => boolean): Element | undefined {
  for (const element of elementsBelow(from)) if (is(element)) return element;
  return undefined;
}

function baseOf(document: Parent, address: string): string {
  const own = first(
    document,
    (element) => element.tagName === "base" && attribute(element, "href") !== undefined,
  );
  return absolute(own === undefined ? undefined : attribute(own, "href"), address) ?? address;
}

/** The part of the page that is the text itself, where the page says which. One without a text says nothing. */
function contentOf(document: Parent): Parent {
  const visible = (element: Element) => !isGone(element);
  const enter = (element: Element) => isPageText(element) && visible(element);
  const mine = (is: (element: Element) => boolean) =>
    outermost(document, is, visible).filter(
      (element) => showsText(lookAt(element)) && hasTextBelow(element, enter),
    );
  // A wiki shows a message in a text of its own before the article, and comments in others behind it, which may be longer than a short page.
  const marked = mine(isMarkedText);
  const own = marked.filter((element) => !isRemark(element));
  const [longest] = (own.length > 0 ? own : marked)
    .map((element) => ({ element, size: textBelow(element, enter).length }))
    .sort((a, b) => b.size - a.size);
  if (longest !== undefined) return longest.element;
  const [main] = mine(
    (element) => element.tagName === "main" || attribute(element, "role") === "main",
  );
  if (main !== undefined) return main;
  const [article, ...others] = mine((element) => element.tagName === "article");
  if (article !== undefined && others.length === 0) return article;
  return first(document, (element) => element.tagName === "body") ?? document;
}

/** What somebody says about the page. */
const REMARK = /(?:^|[\s_-])(?:comments?|repl(?:y|ies)|discussions?)(?=$|[\s_-])/i;
function isRemark(element: Element): boolean {
  for (
    let at: Parent | null = element;
    // What stands on the whole page says what it can do, not what it is.
    at !== null && "tagName" in at && at.tagName !== "body" && at.tagName !== "html";
    at = at.parentNode
  )
    if (REMARK.test(`${attribute(at, "id") ?? ""} ${attribute(at, "class") ?? ""}`)) return true;
  return false;
}

/** The title, and the blocks without it when they begin with it: the page shows it above the text. */
function titled(
  blocks: Block[],
  document: Parent,
  address: string,
): { title: string; blocks: Block[] } {
  const most = KNOWLEDGE_BATCH_LIMITS.title;
  const at = blocks.findIndex(
    (block) =>
      block.kind === "heading" && block.level === 1 && plainText(block.inlines).trim() !== "",
  );
  const heading = blocks[at];
  // A MediaWiki has it outside of the article, where another heading may stand first.
  const above = first(document, (one) => attribute(one, "id") === "firstHeading" && !isGone(one));
  const named = above === undefined ? "" : oneLine(seenText(above, lookAt(above)), most);
  if (
    heading?.kind === "heading" &&
    (named === "" || named === oneLine(plainText(heading.inlines), most))
  ) {
    const whole = plainText(heading.inlines);
    const title = oneLine(whole, most);
    const isWhole = title === oneLine(whole, Number.POSITIVE_INFINITY);
    const hasMore = heading.inlines.some(({ kind }) => kind === "picture");
    return { title, blocks: at === 0 && isWhole && !hasMore ? blocks.slice(1) : blocks };
  }
  if (named !== "") return { title: named, blocks };
  const element = first(document, (one) => one.tagName === "title");
  const title = element === undefined ? "" : oneLine(textBelow(element), most);
  if (title !== "") return { title, blocks };
  const { pathname, hostname } = new URL(address);
  return { title: oneLine(lastPart(pathname), most) || hostname, blocks };
}

function lastPart(path: string): string {
  const part =
    path
      .split("/")
      .filter((one) => one !== "")
      .at(-1) ?? "";
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

const plainText = (inlines: readonly Inline[]) =>
  inlines
    .map((inline) => ("text" in inline ? inline.text : inline.kind === "break" ? " " : ""))
    .join("");

function headOf(document: Parent, base: string): HtmlHead {
  const meta: Record<string, string[]> = {};
  const licences = new Set<string>();
  let language: string | undefined;
  let canonical: string | undefined;
  for (const element of elementsBelow(document)) {
    const { tagName } = element;
    if (tagName === "html") language ??= attribute(element, "lang")?.slice(0, 35);
    if (tagName === "meta") {
      const name = attribute(element, "name")?.trim().toLowerCase() ?? "";
      const content = attribute(element, "content")?.slice(0, 1000);
      if (!META.has(name) || content === undefined) continue;
      const known = meta[name] ?? [];
      if (known.length < 100) meta[name] = [...known, content];
    }
    if (tagName !== "link" && tagName !== "a") continue;
    const rel = relOf(element);
    if (!rel.has("canonical") && !rel.has("license")) continue;
    const address = absolute(attribute(element, "href"), base);
    if (address === undefined) continue;
    if (rel.has("canonical") && tagName === "link") canonical ??= address;
    if (rel.has("license") && licences.size < 10) licences.add(address);
  }
  return {
    ...(language ? { language } : {}),
    ...(canonical === undefined ? {} : { canonical }),
    licences: [...licences],
    meta,
    ...(meta.generator?.some((name) => /^mediawiki\b/i.test(name))
      ? { mediaWiki: mediaWikiHead(document, base) }
      : {}),
  };
}

function mediaWikiHead(document: Parent, base: string): MediaWikiHead {
  const head = first(document, (element) => element.tagName === "head");
  if (head === undefined) return {};
  const link = first(
    head,
    (element) => element.tagName === "link" && relOf(element).has("edituri"),
  );
  const found = absolute(link === undefined ? undefined : attribute(link, "href"), base);
  /** The settings are a script; only these few are looked for, as text, and nothing is run. */
  let settings = "";
  for (const element of elementsBelow(head))
    if (element.tagName === "script" && settings === "") {
      const text = textBelow(element);
      if (text.includes('"wgPageName":')) settings = text;
    }
  const pageName = textIn(/"wgPageName":("(?:[^"\\]|\\.){1,2000}")/.exec(settings)?.[1]);
  const pageId = numberIn(/"wgArticleId":(\d{1,15})\b/.exec(settings)?.[1]);
  const revision = numberIn(/"wgRevisionId":(\d{1,15})\b/.exec(settings)?.[1]);
  const language = /"wgPageContentLanguage":"([a-z0-9-]{2,30})"/i.exec(settings)?.[1];
  const nameSpace = numberIn(/"wgNamespaceNumber":(-?\d{1,6})\b/.exec(settings)?.[1]);
  return {
    ...(found?.startsWith("http") ? { interface: found.split(/[?#]/, 1)[0] as string } : {}),
    ...(pageName === undefined ? {} : { pageName }),
    // 0: it has no article, as a special page.
    ...(pageId === undefined || pageId === 0 ? {} : { pageId }),
    ...(revision === undefined || revision === 0 ? {} : { revision }),
    ...(nameSpace === undefined ? {} : { nameSpace }),
    ...(language === undefined ? {} : { language: language.toLowerCase() }),
  };
}

const numberIn = (text: string | undefined) => (text === undefined ? undefined : Number(text));

function textIn(quoted: string | undefined): string | undefined {
  if (quoted === undefined) return undefined;
  try {
    return String(JSON.parse(quoted));
  } catch {
    return undefined;
  }
}

function leadsTo(document: Parent, base: string): string[] {
  const found = new Set<string>();
  for (const element of seenElements(document)) {
    if (found.size >= MAX_LEADS) break;
    if ((element.tagName !== "a" && element.tagName !== "area") || relOf(element).has("nofollow"))
      continue;
    const address = absolute(attribute(element, "href"), base);
    if (address?.startsWith("http")) found.add(pageOf(address));
  }
  return [...found];
}
