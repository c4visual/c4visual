import { createHash } from "node:crypto";
import { KNOWLEDGE_BATCH_LIMITS } from "@c4visual/api-contract";
import { cleanForeignText } from "@c4visual/markdown";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { count, type DocumentOptions, type LostCounts, Pictures, titleOf } from "../document/page";
import { DocumentRefused } from "../document/refused";
import { HtmlRefused, readHtml } from "../html";
import type { ZipEntry } from "../zip";
import { filesOf, unpack } from "./open";
import { commonFolder, treeOf } from "./tree";

// The pages of a zip, such as a wiki or a site saved as files (#661). A Markdown page becomes HTML first, so that both go the one way that lets through
// only what is named.

const HTML = /\.x?html?$/i;
const MARKDOWN = /\.(?:md|markdown)$/i;
const PICTURE = /\.(?:png|jpe?g|gif|webp|svg|bmp|ico|tiff?|avif)$/i;
/** What a site needs to look like itself, and nobody misses. */
const HELPERS =
  /\.(?:css|js|mjs|cjs|json|map|xml|xsl|woff2?|ttf|otf|eot|less|scss|htaccess|ya?ml)$|(?:^|\/)[^./]+$/i;
/** One page, unpacked. */
const PAGE_BYTES = 20 * 1024 * 1024;
/** Characters of a path; with the name of the file before it, it is what names the page. */
const PATH = KNOWLEDGE_BATCH_LIMITS.reference - KNOWLEDGE_BATCH_LIMITS.label - 1;
/** No host has this name (RFC 2606). */
const ROOT = "https://zip.invalid/";

/** Hands out the pages and folders of a zip and answers how many there are. */
export async function readPages(
  data: Uint8Array,
  entries: readonly ZipEntry[],
  options: DocumentOptions,
): Promise<number> {
  const stored = filesOf(entries, options.zip.unpackedBytes);
  const common = commonFolder([...stored.keys()]);
  const files = new Map(
    [...stored].map(([path, entry]) => [shown(path.slice(common.length)), entry]),
  );
  const isPage = (path: string) => (HTML.test(path) || MARKDOWN.test(path)) && path.length <= PATH;
  const pages = [...files.keys()].filter(isPage);
  if (pages.length === 0)
    // Files of other programs are zips, too, and most say what they are.
    throw new DocumentRefused(files.has("mimetype") ? "type" : "zip-without-pages");
  const others = [...files.keys()].filter(
    (path) => !isPage(path) && !PICTURE.test(path) && !HELPERS.test(path),
  );
  if (others.length > 0) await options.about({ "documents-inside": others.length });

  const pictures = new Pictures(options);
  const find = finder(files.keys());
  const tree = treeOf(pages);
  const target = finder(tree.map(({ path }) => path));
  const link = (address: string): string => {
    const path = target(address);
    if (path !== undefined) return `page:${keyOf(`${options.name}/${path}`)}`;
    // A page that is not there: the app shows such a link as text.
    return address.startsWith(ROOT) ? `page:${keyOf(address)}` : address;
  };
  /** A page as it can be read; `undefined`: nobody could show it. */
  const pageOf = async (path: string, entry: ZipEntry, lost: LostCounts) => {
    if (entry.size > PAGE_BYTES) return undefined;
    const bytes = unpack(data, entry);
    if (bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3)
      throw new DocumentRefused("unsafe-zip");
    const isMarkdown = MARKDOWN.test(path);
    const html = isMarkdown ? htmlOf(bytes) : bytes;
    const said = {
      // Without its ending: a page without a title is called after its address.
      address: ROOT + encoded(path.replace(/\.[a-z]+$/i, "")),
      link,
      ...(isMarkdown ? { charset: "utf-8" } : {}),
    };
    try {
      const first = readHtml(html, said);
      if (!pictures.areWanted || first.pictures.length === 0) return first;
      const names = new Map<string, string>();
      for (const address of first.pictures) {
        const at = find(address);
        const from = at === undefined ? undefined : files.get(at);
        const found = await pictures.named(
          at === undefined || from === undefined
            ? undefined
            : { key: at, size: from.size, bytes: () => unpack(data, from) },
        );
        if ("name" in found) names.set(address, found.name);
        else count(lost, found.lost);
      }
      return names.size === 0 ? first : readHtml(html, { ...said, pictures: names });
    } catch (error) {
      if (error instanceof HtmlRefused) return undefined;
      throw error;
    }
  };

  for (const [index, { path, above }] of tree.entries()) {
    const lost: LostCounts = {};
    const entry = files.get(path);
    const page = entry === undefined ? undefined : await pageOf(path, entry, lost);
    if (entry !== undefined && page === undefined) count(lost, "unreadable-text");
    for (const one of page?.lost ?? []) count(lost, one.code, one.count);
    const name = path.replace(/\/$/, "").split("/").at(-1) as string;
    const text = page?.text.trim() ?? "";
    await options.page({
      ...{ number: index + 1, kind: "entry", path, above, text, lost },
      title: titleOf(page?.title ?? name, KNOWLEDGE_BATCH_LIMITS.title),
      tables: text.match(TABLE)?.length ?? 0,
    });
  }
  return tree.length;
}

const TABLE = /^[ >]*\|(?: ?:?-+:? ?\|)+$/gm;

/** As the server makes a page's key of its reference. */
const keyOf = (reference: string) =>
  createHash("sha256").update(reference).digest("hex").slice(0, 32);

/** A path as it may stand in an address and be shown: what no reader sees is written out. */
function shown(path: string): string {
  if (cleanForeignText(path) === path && !/[\p{Cc}\u2028\u2029]/u.test(path)) return path;
  return path.replace(/[^\p{L}\p{N}\p{P} /]/gu, (sign) => encodeURIComponent(sign));
}

const encoded = (path: string) => path.split("/").map(encodeURIComponent).join("/");

/** Finds the file an address in a page means. A server finds more than the exact name, and so do the pages that count on it. */
function finder(paths: Iterable<string>): (address: string) => string | undefined {
  const byName = new Map<string, string>();
  for (const path of paths) byName.set(path, path);
  for (const path of [...byName.keys()]) {
    const lower = path.toLowerCase();
    if (!byName.has(lower)) byName.set(lower, path);
  }
  return (address) => {
    if (!address.startsWith(ROOT)) return undefined;
    let path = address.slice(ROOT.length).split(/[?#]/, 1)[0] as string;
    try {
      path = decodeURIComponent(path);
    } catch {
      // As it is written.
    }
    path = path.normalize("NFC");
    const bare = path.replace(/\/$/, "");
    for (const one of [
      path,
      ...[".html", ".htm", ".md", "/index.html", "/index.htm", "/index.md", "/README.md", "/"].map(
        (end) => bare + end,
      ),
      // A page written as Markdown leads to what it becomes on the site.
      bare.replace(HTML, ".md"),
    ]) {
      const found = byName.get(one) ?? byName.get(one.toLowerCase());
      if (found !== undefined) return found;
    }
    return undefined;
  };
}

/** Facts before the text, as many programs that make sites want them. */
const FACTS = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

/** HTML inside Markdown goes on as it stands: the reader of HTML drops a script, and GitHub's filter would write it out as text. */
const AS_IT_IS: ReturnType<typeof gfmHtml> = {
  exit: {
    htmlFlowData(token) {
      this.raw(this.sliceSerialize(token));
    },
    htmlTextData(token) {
      this.raw(this.sliceSerialize(token));
    },
  },
};

function htmlOf(bytes: Uint8Array): Uint8Array {
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder("windows-1252").decode(bytes);
  }
  const facts = FACTS.exec(text);
  const title = /^title:[ \t]*(["']?)(.+?)\1[ \t]*$/m.exec(facts?.[1] ?? "")?.[2];
  const html = micromark(facts === null ? text : text.slice(facts[0].length), {
    allowDangerousHtml: true,
    extensions: [gfm()],
    htmlExtensions: [gfmHtml(), AS_IT_IS],
  });
  const head =
    title === undefined
      ? ""
      : `<title>${title.replace(/[&<]/g, (sign) => `&#${sign.charCodeAt(0)};`)}</title>`;
  return Buffer.from(`<!doctype html>${head}<body><main>${html}</main>`);
}
