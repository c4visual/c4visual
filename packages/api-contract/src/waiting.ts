import type { OrgKey } from "@c4visual/model";
import { z } from "zod";
import { DocumentKeySchema } from "./documents";
import { KNOWLEDGE_SOURCE_KINDS } from "./knowledge";
import {
  CommitId,
  ElementKeySchema,
  IsoDateTime,
  OrgKeySchema,
  RefName,
  WritableRef,
} from "./primitives";
import { ProcessStepId } from "./process-comments";
import { ProposalNumber } from "./proposals";
import { ReaderReportDay, ReportableRef } from "./reader-reports";

// „Zu erledigen“ (#573): what waits for a department, or for the Experts. One route and one shape for every kind of entry, also
// for later ones that belong to no version (`ref` is `null` then): a new kind is a new member of `WaitingEntry`.

/**
 * In the order of the list. `approval`: a proposal with documents to approve; `question`: one with an open Rückfrage; `report`: what
 * readers reported about one place (ADR-0052); `changed`: a text whose step changed since somebody stood behind it;
 * `revised`: a text an Expert took over together with a change of its step; `knowledge`: a knowledge source whose system or
 * module no open version has any more (#660); `update`: one whose update failed, whose new state waits for a decision, or whose last
 * update is longer ago than it allows (#663). Both are for the Experts, belong to no version and are not counted in the weekly mail. Append only.
 */
export const WAITING_KINDS = [
  "approval",
  "question",
  "report",
  "changed",
  "revised",
  "knowledge",
  "update",
] as const;

export const WaitingKind = z.enum(WAITING_KINDS);

export type WaitingKind = z.infer<typeof WaitingKind>;

/** Whose list: a department's, or `experts`: documents of the catalog, and the departments without a KeyUser. */
export const WaitingScope = z.union([OrgKeySchema, z.literal("experts")]);

export type WaitingScope = OrgKey | "experts";

export const WaitingParams = z.strictObject({ ref: WritableRef });

export type WaitingParams = z.infer<typeof WaitingParams>;

export const WaitingQuery = z.strictObject({ for: WaitingScope });

export type WaitingQuery = z.infer<typeof WaitingQuery>;

const entry = {
  /** The version the entry belongs to; `null` for a kind that belongs to none. */
  ref: RefName.nullable(),
  /** The department it is about; `null` for the catalog, or when no single one is known. */
  department: OrgKeySchema.nullable(),
};

const aboutProposal = {
  ...entry,
  proposal: ProposalNumber,
  title: z.string(),
  /** Who made it, and who answers a Rückfrage. */
  author: z.string().nullable(),
};

const aboutText = { ...entry, document: DocumentKeySchema, name: z.string() };

/** Why a knowledge source has to be looked after; of several the first. */
export const KNOWLEDGE_UPDATE_REASONS = ["failed", "halted", "decide", "due", "outdated"] as const;

export const KnowledgeUpdateReason = z.enum(KNOWLEDGE_UPDATE_REASONS);

export type KnowledgeUpdateReason = z.infer<typeof KnowledgeUpdateReason>;

export const WaitingEntry = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("approval"),
    ...aboutProposal,
    updatedAt: IsoDateTime,
    /** It conflicts with its target: an Expert resolves that first, and only then somebody can approve it. */
    conflict: z.boolean(),
    /** Whose turn it is once nothing conflicts: a KeyUser of the department other than the author, or (`false`) the Experts. No right. */
    byDepartment: z.boolean(),
  }),
  z.object({
    kind: z.literal("question"),
    ...aboutProposal,
    /** Who asked, and when; `null` when the comment is deleted. */
    asked: z.object({ by: z.string().nullable(), at: IsoDateTime }).nullable(),
  }),
  z.object({
    kind: z.literal("report"),
    ...entry,
    /** Where it was reported: the version of the list, or an open proposal for it. */
    at: ReportableRef,
    element: ElementKeySchema,
    step: ProcessStepId.optional(),
    name: z.string(),
    stepName: z.string().nullable(),
    count: z.int().min(1),
    latest: ReaderReportDay,
    /** What is no longer in the version `at`: the element, or only its step. */
    gone: z.enum(["element", "step"]).nullable(),
  }),
  z.object({
    kind: z.literal("changed"),
    ...aboutText,
    /** Who stood behind it last, and since when. */
    person: z.string().nullable(),
    since: IsoDateTime,
  }),
  z.object({
    kind: z.literal("revised"),
    ...aboutText,
    person: z.string().nullable(),
    since: IsoDateTime,
    /** The step changed once more after that: only the document's page shows how, so it is confirmed there. */
    changed: z.boolean(),
    /** What `confirmDocument` has to be sent for „Gilt weiterhin“; `null` when the caller may not say so, and when `changed`. */
    confirm: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("knowledge"),
    ...entry,
    /** The source, its name, and the key it hangs on: to be moved to another system or deleted. */
    source: z.uuid(),
    name: z.string(),
    element: ElementKeySchema,
    /** A dictionary belongs to a system, never to a module. */
    sourceKind: z.enum(KNOWLEDGE_SOURCE_KINDS),
  }),
  z.object({
    kind: z.literal("update"),
    ...entry,
    source: z.uuid(),
    name: z.string(),
    /** The system or module it is about, and a version that has it, first the open one; `null` while that is not known. */
    element: ElementKeySchema,
    version: ReportableRef.nullable(),
    why: KnowledgeUpdateReason,
    /** When the update failed, the new state was ready, or the last update came into use. */
    since: IsoDateTime,
  }),
]);

export type WaitingEntry = z.infer<typeof WaitingEntry>;

/** The lists of „Anleitungen“: work instructions, test cases, guides to systems. */
export const DOCUMENT_LISTS = ["instructions", "tests", "systems"] as const;

export const UnconfirmedPlace = z.object({
  /** `null`: the catalog. */
  department: OrgKeySchema.nullable(),
  list: z.enum(DOCUMENT_LISTS),
  count: z.int().min(1),
  changed: z.int().min(0),
});

export type UnconfirmedPlace = z.infer<typeof UnconfirmedPlace>;

/** What waits in another open version, in numbers. */
export const WaitingElsewhere = z.object({
  ref: WritableRef,
  /** To approve, or with a Rückfrage. */
  proposals: z.int().min(0),
  reports: z.int().min(0),
  /** Texts whose step changed, whoever let them in. */
  changed: z.int().min(0),
});

export type WaitingElsewhere = z.infer<typeof WaitingElsewhere>;

/**
 * Answer of `waiting`. `complete` is `false` while the server still works something out in the background: ask again soon.
 */
export const WaitingResponse = z.object({
  commit: CommitId,
  entries: z.array(WaitingEntry),
  /** Texts taken over that nobody of the department has confirmed: an offer, so they are only counted. */
  unconfirmed: z.object({
    count: z.int().min(0),
    /** Of these, those with a changed step. */
    changed: z.int().min(0),
    /** The same by where they are listed: one filter of „Anleitungen“ each. */
    places: z.array(UnconfirmedPlace),
  }),
  /** The other open versions with something in them, `main` first. */
  elsewhere: z.array(WaitingElsewhere),
  /**
   * The versions, `ref` too, whose texts could not be read again and again, or whose readers' reports could not be placed: nobody waits for
   * them (`complete`), and more may be to do in them. They are tried again. Left out by an older server.
   */
  unread: z.array(WritableRef).default([]),
  complete: z.boolean(),
});

export type WaitingResponse = z.infer<typeof WaitingResponse>;

/** Answer of `waitingCount`: the entries of all departments the caller is a KeyUser of. */
export const WaitingCountResponse = z.object({
  count: z.int().min(0),
  /** The same for each of these departments with something in it. */
  departments: z.array(z.object({ department: OrgKeySchema, count: z.int().min(1) })),
  complete: z.boolean(),
});

export type WaitingCountResponse = z.infer<typeof WaitingCountResponse>;
