import { z } from "zod";
import { KnowledgeReport } from "./knowledge";
import { SiteLicence } from "./knowledge-site";
import { IsoDateTime } from "./primitives";

// Reading a site again (#663): by a click or by a schedule. The finished update goes live by itself, unless one of the holds below is true (ADR-0053 §2).

/** How often a source is read again by itself. */
export const KNOWLEDGE_RHYTHMS = ["weekly", "monthly"] as const;

/** Why a complete update waits for an Expert. An incomplete one always does. */
export const KNOWLEDGE_HOLDS = [
  /** Fewer than half of the pages in use. */
  "fewer-pages",
  /** The site names another licence than in the reading in use, or none any more. */
  "licence",
  /** New text stands where an Expert once took a page out for good (#660). */
  "same-place",
  /** Somebody has said meanwhile that the original does not exist any more: what is in use may be the last good copy. */
  "ended",
] as const;

export type KnowledgeHold = (typeof KNOWLEDGE_HOLDS)[number];

/** What an update that is due waits for. It runs once afterwards. */
export const KNOWLEDGE_UPDATE_WAITS = [
  /** The knowledge container is not connected. */
  "container",
  /** The admin does not allow the host any more. */
  "host",
  /** A prepared state is open. */
  "state",
  /** Another site is being read. */
  "busy",
  /** Nothing: it begins with the next look, within a minute. */
  "look",
] as const;

export type KnowledgeUpdateWait = (typeof KNOWLEDGE_UPDATE_WAITS)[number];

export const KnowledgeUpdates = z.object({
  /** The state in use was read from a site, so it can be read again in the same way. */
  canUpdate: z.boolean(),
  /** An update asks only for what changed, so „Alles neu lesen“ is something else. */
  byRevision: z.boolean(),
  every: z.enum(KNOWLEDGE_RHYTHMS).nullable(),
  /** When the next one is due; `null` without a schedule. */
  dueAt: IsoDateTime.nullable(),
  /** Of one that is due. */
  waitsFor: z.enum(KNOWLEDGE_UPDATE_WAITS).nullable(),
  /** Since when no update has succeeded and nobody has acted; also while the next attempt runs. */
  haltedSince: IsoDateTime.nullable(),
  /** The id of the prepared state that was there then, so that nobody takes `held` for another one. Missing from a server before 0.6.7. */
  open: z.uuid().nullable().optional(),
  /** `held` is not the last word: that one is still read from its site, or it is an update nobody has settled yet, which may go live by itself in a moment. */
  settling: z.boolean().optional(),
  /**
   * What a person has to know before the prepared state is used: why an update did not go live by itself, and of every reading that the site names another licence. With `licence` in it the
   * server wants the basis again (`useKnowledgeState`), else it refuses one. `null`: nothing.
   */
  held: z
    .object({
      /** `false`: a person has read the site again, and it would never have gone live by itself. */
      isUpdate: z.boolean().default(true),
      for: z.array(z.enum(KNOWLEDGE_HOLDS)),
      licenceBefore: SiteLicence.nullable(),
      licenceNow: SiteLicence.nullable(),
    })
    .nullable(),
  /** What the update that is in use left out of pictures that were there before (`KnowledgeReport`); `null`: none. */
  picturesGone: KnowledgeReport.pick({ picturesGone: true, picturesGoneFrom: true }).nullable(),
});

export type KnowledgeUpdates = z.infer<typeof KnowledgeUpdates>;

export const ScheduleKnowledgeUpdatesRequest = z.strictObject({
  every: z.enum(KNOWLEDGE_RHYTHMS).nullable(),
});

export type ScheduleKnowledgeUpdatesRequest = z.infer<typeof ScheduleKnowledgeUpdatesRequest>;

/** `all`: „Alles neu lesen“, also what has not changed by its revision. */
export const StartKnowledgeUpdateRequest = z.strictObject({ all: z.boolean() });

export type StartKnowledgeUpdateRequest = z.infer<typeof StartKnowledgeUpdateRequest>;
