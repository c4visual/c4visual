import { createHash } from "node:crypto";
import { isPageOfReading } from "@c4visual/api-contract";
import { HtmlRefused, readHtml } from "@c4visual/import/html";
import type { HtmlAbout } from "./html-page";
import type { Reader } from "./readers";

/** Addresses in one part: a page may lead to thousands. */
const LEADS = 1000;

/** One page of a site, in the closed-off process. */
export const htmlReader: Reader<"html"> = async (file, out, { about }) => {
  const whole = await file.whole();
  const { address, charset, pictures, credits, links, ...reading }: HtmlAbout = JSON.parse(
    whole.toString("utf8", 0, about),
  );
  try {
    const page = readHtml(whole.subarray(about), {
      address,
      charset: charset ?? undefined,
      // Another page of the site is one of the source; whether it is there, the app sees when somebody reads.
      link: (to) => {
        const other = to.split("#", 1)[0] as string;
        if (links !== undefined) {
          const article = Object.hasOwn(links, other) ? links[other] : undefined;
          return article === undefined ? to : `page:${keyOf(article)}`;
        }
        return isPageOfReading(reading, other) ? `page:${keyOf(other)}` : to;
      },
      pictures: new Map(Object.entries(pictures)),
      credits: credits === undefined ? undefined : new Map(Object.entries(credits)),
    });
    const { leadsTo, links: _, ...rest } = page;
    for (let at = 0; at < leadsTo.length; at += LEADS)
      await out({ leadsTo: leadsTo.slice(at, at + LEADS) });
    await out({ page: rest });
  } catch (error) {
    if (!(error instanceof HtmlRefused)) throw error;
    await out({ refused: error.code });
  }
};

/** As the server makes a page's key of its reference. */
const keyOf = (reference: string) =>
  createHash("sha256").update(reference).digest("hex").slice(0, 32);
