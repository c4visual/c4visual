import { gunzipSync } from "node:zlib";
import type { Robots } from "./robots";

// The map of a site (`sitemap.xml`): addresses it names itself. Read without a parser of XML: only what stands between `<loc>` marks counts, and whatever else is in
// the file does nothing.

const MAP_BYTES = 10 * 1024 * 1024;
const MOST_MAPS = 20;
const MOST_ADDRESSES = 100_000;
const MOST_WAITING = 1000;
const MOST_LETTERS = 2000;

export interface MapSite {
  readonly origin: string;
  readonly robots: Robots;
  file(address: string, bytes: number): Promise<Buffer | undefined>;
}

/** The addresses one map after the other names, as far as they are `wanted`; nothing at all when there is no map. */
export async function* addressesOnMaps(
  site: MapSite,
  wanted: (address: string) => boolean,
): AsyncGenerator<string[]> {
  const waiting =
    site.robots.sitemaps.length > 0
      ? site.robots.sitemaps.slice(0, MOST_WAITING)
      : [`${site.origin}/sitemap.xml`];
  const seen = new Set<string>();
  let left = MOST_ADDRESSES;
  for (
    let next = waiting.shift();
    next !== undefined && seen.size < MOST_MAPS;
    next = waiting.shift()
  ) {
    if (seen.has(next)) continue;
    seen.add(next);
    const xml = unpacked(await site.file(next, MAP_BYTES));
    if (xml === undefined || !/<(?:urlset|sitemapindex)[\s>]/.test(xml.slice(0, 5000))) continue;
    const isIndex = /<sitemapindex[\s>]/.test(xml.slice(0, 5000));
    const found: string[] = [];
    for (const address of locations(xml)) {
      // Asked before it is kept: a map can hold more than this program has memory for.
      if (isIndex) {
        if (waiting.length < MOST_WAITING && address.length <= MOST_LETTERS) waiting.push(address);
      } else if (left > 0 && wanted(address)) {
        found.push(address);
        left--;
      }
    }
    yield found;
  }
}

function unpacked(file: Buffer | undefined): string | undefined {
  if (file === undefined) return undefined;
  if (file[0] !== 0x1f || file[1] !== 0x8b) return file.toString("utf8");
  try {
    return gunzipSync(file, { maxOutputLength: MAP_BYTES }).toString("utf8");
  } catch {
    return undefined;
  }
}

function* locations(xml: string): Generator<string> {
  for (let at = xml.indexOf("<loc>"); at >= 0; at = xml.indexOf("<loc>", at + 5)) {
    const end = xml.indexOf("<", at + 5);
    if (end < 0) return;
    const text = xml.slice(at + 5, Math.min(end, at + 5000)).trim();
    const address = text.replaceAll("&amp;", "&");
    if (URL.canParse(address)) yield new URL(address).href;
  }
}
