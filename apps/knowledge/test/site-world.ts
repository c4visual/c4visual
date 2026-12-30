import type { SiteBatch, SiteJobParameters, SiteNext } from "@c4visual/api-contract";
import { creditsOf } from "@c4visual/markdown";
import type { JobContext } from "../src/jobs/job";
import { readSite, type SiteTools, siteLook } from "../src/jobs/site";
import type { SitePage } from "../src/reading/html-page";
import { htmlReader } from "../src/reading/html-reader";
import { Refused } from "../src/server-client";
import { WebClient } from "../src/web/client";
import { Pace } from "../src/web/pace";
import { PageUnread } from "../src/web/site";
import { type Answer, inventedSite } from "./invented-site";

// The jobs of a site with this file in the place of the server: it keeps the list as the server does.

export const HOST = "https://wiki.example.com";
export const START = `${HOST}/doku/`;
const LONG = "Eine Bestellung legt der Einkauf an, und die Leitung gibt sie frei. ".repeat(4);
export const html = (title: string, body = ""): Answer => ({
  body: `<title>${title}</title><main><h1>${title}</h1><p>${LONG}</p>${body}</main>`,
});

/** The reader as the closed-off process runs it, but in this one: each process takes its time. */
export const readHere: SiteTools["read"] = async (file, about) => {
  const parts: Record<string, unknown>[] = [];
  const before = Buffer.from(JSON.stringify(about));
  const whole = Buffer.concat([before, file]);
  await htmlReader(
    { bytes: whole.length, whole: async () => whole, chunks: undefined as never },
    async (part) => {
      parts.push(part as never);
    },
    { reader: "html", bytes: whole.length, about: before.length },
  );
  if (parts.some((part) => "refused" in part)) throw new PageUnread("too-large");
  const leadsTo = parts.flatMap((part) => (part.leadsTo as string[] | undefined) ?? []);
  return { ...(parts.at(-1)?.page as SitePage), leadsTo };
};

export async function world(
  /** By path, or a function of it. */
  pages: Record<string, Answer | (() => Answer)> | ((path: string) => Answer | undefined),
  tools: Partial<SiteTools> = {},
  hosts = ["wiki.example.com:443", "bilder.example.com:443"],
) {
  const site = await inventedSite((path, { headers }) => {
    if (typeof pages === "function") return pages(path) ?? { status: 404 };
    const found = pages[`${headers.host === "wiki.example.com" ? "" : headers.host}${path}`];
    return typeof found === "function" ? found() : (found ?? { status: 404 });
  });
  const batches: SiteBatch[] = [];
  const list = new Map<string, boolean>();
  /** Of a MediaWiki, the numbers of its articles. */
  const pageIds = new Map<string, number>();
  /** The texts of articles that have not changed since the state in use, by their address. */
  const inUse = new Map<string, string>();
  /** Those of them that have another revision by now. */
  const changed = new Set<string>();
  /** Those of them that lacked other pictures last time. */
  const open = new Set<string>();
  const pictures: Buffer[] = [];
  const told: number[] = [];
  let refuse: (batch: SiteBatch) => boolean = () => false;
  const context: JobContext = {
    next: 1,
    signal: AbortSignal.timeout(20_000),
    input: () => Promise.reject(new Error("no file")),
    nextStep: async (): Promise<SiteNext> => {
      const waiting = [...list].filter(([, isDone]) => !isDone).slice(0, 50);
      const addresses = waiting.map(([address]) => address);
      const shown = addresses.flatMap((address) => {
        const credits = creditsOf(inUse.get(address) ?? "") ?? [];
        const isOpen = open.has(address) ? { isOpen: true as const } : {};
        return credits.length === 0 ? [] : [{ address, credits, ...isOpen }];
      });
      return {
        addresses,
        kept: shown.filter(({ address }) => !changed.has(address)),
        before: shown.filter(({ address }) => changed.has(address)),
        pageIds: addresses.flatMap((address) => pageIds.get(address) ?? []),
      };
    },
    async picture(bytes) {
      told.push(clock);
      pictures.push(Buffer.from(bytes));
      return bytes.toString() === "kaputt"
        ? { lost: "broken" }
        : { hash: String(pictures.length).repeat(64).slice(0, 64) };
    },
    async batch(batch) {
      const one = batch as SiteBatch;
      if (refuse(one)) throw new Refused({ refused: "batch" });
      batches.push(one);
      told.push(clock);
      // The answer of a look has no list.
      if (!Array.isArray(one.pages)) return;
      for (const { listed } of [...one.pages, ...one.unread]) list.set(listed, true);
      const others = [...(one.skipped ?? []), ...(one.stays ?? [])];
      if (one.without !== undefined) others.push(one.without.listed);
      for (const listed of others) list.set(listed, true);
      for (const { address, pageId } of one.articles ?? []) {
        if (!list.has(address)) list.set(address, false);
        pageIds.set(address, pageId);
      }
      for (const address of one.found) if (!list.has(address)) list.set(address, false);
    },
  };
  // One clock for all of it. Nobody waits here; how long the pauses are is tested with the client.
  let clock = 0;
  const pace = new Pace({
    pauseMs: 1000,
    now: () => clock,
    wait: async (ms) => {
      clock += ms;
    },
  });
  const client = new WebClient({ hosts, connect: site.connect, pace, agent: "C4visual/1" });
  const all: SiteTools = {
    ...{ web: () => ({ pace, client }), read: readHere, now: () => clock },
    ...tools,
  };
  return {
    ...{ ...site, batches, list, pictures, inUse, changed, open },
    /** The longest time in minutes in which the server heard nothing. */
    silence: () => {
      const at = [0, ...told, clock];
      return Math.max(...at.slice(1).map((one, before) => one - (at[before] as number))) / 60_000;
    },
    look: async (start = START) => {
      await siteLook({ start, pictures: false }, context, all);
      return batches[0];
    },
    read: async (more: Partial<SiteJobParameters> = {}) => {
      const start = more.start ?? START;
      if (more.mediaWiki?.way !== "interface" && !list.has(start)) list.set(start, false);
      const usual = { pictures: false, hasRead: false, mediaWiki: null, hasList: false };
      await readSite({ ...usual, ...more, start }, context, all);
      return batches;
    },
    refuseWhen: (when: (batch: SiteBatch) => boolean) => {
      refuse = when;
    },
    pagesRead: () => batches.flatMap((batch) => batch.pages.map(({ page }) => page)),
    unread: () =>
      batches.flatMap((batch) =>
        batch.unread.map(({ listed, code }) => [listed.slice(START.length), code]),
      ),
  };
}
