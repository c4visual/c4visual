import { createHash } from "node:crypto";
import type { SitePage } from "../reading/html-page";
import { Refused } from "../server-client";
import type { Site } from "../web/site";
import type { JobContext } from "./job";
import type { LostPicture, Step } from "./step";

/** For the pictures of one page; the server does not wait for ever, and there are other pages. */
const PICTURES_MS = 5 * 60_000;

/** The pictures of the pages: each address is asked for once in a run. */
export class Pictures {
  readonly #site: Pick<Site<ReadPageLike>, "picture">;
  readonly #context: JobContext;
  readonly #known = new Map<string, string | Lost>();

  readonly #step: Step;
  readonly #now: () => number;

  constructor(
    site: Pick<Site<ReadPageLike>, "picture">,
    context: JobContext,
    step: Step,
    now: () => number,
  ) {
    this.#site = site;
    this.#context = context;
    this.#step = step;
    this.#now = now;
  }

  async bring(
    addresses: readonly string[],
  ): Promise<{ hashes: Record<string, string>; lost: LostPicture[]; mayCome: boolean }> {
    const hashes: Record<string, string> = {};
    const lost: LostPicture[] = [];
    /** Whether one of those that are missing may come another day. */
    let mayCome = false;
    const until = this.#now() + PICTURES_MS;
    for (const address of addresses) {
      await this.#step.tell();
      // By a short name: a run may see a hundred thousand of them.
      const key = createHash("sha256").update(address).digest("base64url");
      const known = this.#known.get(key);
      if (known === undefined && this.#now() >= until) {
        lost.push("picture-missing");
        mayCome = true;
        continue;
      }
      const one = known ?? (await this.#ask(address));
      this.#known.set(key, one);
      if (typeof one === "string") hashes[address] = one;
      else {
        lost.push(one.lost);
        mayCome ||= one.mayCome === true;
      }
    }
    return { hashes, lost, mayCome };
  }

  async #ask(address: string): Promise<string | Lost> {
    const bytes = await this.#site.picture(address);
    if (bytes === "later") return { lost: "picture-missing", mayCome: true };
    if (typeof bytes === "string") return { lost: `picture-${bytes}` };
    try {
      const answer = await this.#context.picture(bytes);
      return "hash" in answer ? answer.hash : { lost: LOST[answer.lost] };
    } catch (error) {
      // Larger than this install takes.
      if (error instanceof Refused && error.refusal === "batch")
        return { lost: "picture-too-large" };
      throw error;
    }
  }
}

interface Lost {
  readonly lost: LostPicture;
  readonly mayCome?: true;
}

type ReadPageLike = { readonly text: string; readonly head: SitePage["head"] };

const LOST = {
  type: "picture-type",
  broken: "picture-unreadable",
  animated: "picture-animated",
  dimensions: "picture-too-large",
  refused: "picture-refused",
} as const;
