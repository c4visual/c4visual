import {
  DOCUMENT_FACT_KINDS,
  DOCUMENT_KINDS,
  type ElementKey,
  isElementKey,
  type OrgKey,
  type ProcessKey,
} from "@c4visual/model";
import { z } from "zod";
import { AuditTransport } from "./audit";
import { DocumentPicture } from "./pictures";
import {
  CommitId,
  DocumentKeySchema,
  IsoDateTime,
  RefName,
  RefOrCommit,
  RefSlug,
  WritableRef,
} from "./primitives";
import { ProposalNumber } from "./proposals";

// One document in any version (ADR-0049 §5 to §7, #558): its text, who changed it, and who stands behind it.

export { DocumentKeySchema };

/** Path of the document routes: a document at a ref or commit. */
export const DocumentParams = z.strictObject({ ref: RefOrCommit, key: DocumentKeySchema });

export type DocumentParams = z.infer<typeof DocumentParams>;

/**
 * How a text came in (ADR-0049 §7): `approved` („Freigegeben von …“), merged or committed by a KeyUser of the
 * owning department, or by an Expert for a document about a system, from a login session or with a git push; `taken-over`
 * („Übernommen von …“) in every other case, also with an API token over REST.
 */
export const DOCUMENT_APPROVAL_STATES = ["approved", "taken-over"] as const;

export const DocumentApprovalState = z.enum(DOCUMENT_APPROVAL_STATES);

export type DocumentApprovalState = z.infer<typeof DocumentApprovalState>;

/** Who stands behind a text, since when, and by which commit. */
export const DocumentApproval = z.object({
  state: DocumentApprovalState,
  /** The name of who merged, committed or pushed it; `null` when no person of this install is known. */
  person: z.string().nullable(),
  at: IsoDateTime,
  commit: CommitId,
  /** How it came in: `git` for a push, named as such. `null` when only the commit tells of it. */
  channel: AuditTransport.nullable(),
  /**
   * Who wrote the text last before it was let in, by name, and whether that is the person above (ADR-0051). Both left out where
   * nothing is recorded: before release 0.6.1, and when only the commit tells of the approval.
   */
  writer: z.string().optional(),
  sameAsWriter: z.boolean().optional(),
});

export type DocumentApproval = z.infer<typeof DocumentApproval>;

const AnyElementKey = z.custom<ElementKey>(
  (value) => typeof value === "string" && value.includes(":"),
  "Expected an element key",
);

/** One fact a document rests on (`DocumentFact` of `@c4visual/model`). */
export const DocumentFactSchema = z.object({
  fact: z.enum(DOCUMENT_FACT_KINDS),
  key: AnyElementKey.optional(),
  name: z.string().optional(),
});

/** The facts of one step, or of the element itself. */
export const DocumentFactPartSchema = z.object({
  step: z.string().optional(),
  facts: z.array(DocumentFactSchema),
  /**
   * Whether the version before had this step already, with other facts: the step changed together with the
   * text. `null` when only the commit tells of the approval.
   */
  changed: z.boolean().nullable(),
});

/** What one `describes` line of a document rests on, as of the commit it was approved or attached with. */
export const DocumentBasis = z.object({
  target: AnyElementKey,
  step: z.string().optional(),
  commit: CommitId,
  parts: z.array(DocumentFactPartSchema),
});

export type DocumentBasis = z.infer<typeof DocumentBasis>;

/** One kind of fact that is not what it was, all of it before and now (`DocumentFactChange` of `@c4visual/model`). */
export const DocumentFactChangeSchema = z.object({
  fact: z.enum(DOCUMENT_FACT_KINDS),
  before: z.array(DocumentFactSchema),
  after: z.array(DocumentFactSchema),
});

/**
 * What became of what one `describes` line names since the text was approved (`DocumentTargetChange` of
 * `@c4visual/model`): `gone` when the process or the system itself is no more, else its steps, each `changed`, `added` or
 * `gone`. A part without `step` is the system itself.
 */
export const DocumentTargetChangeSchema = z.object({
  target: AnyElementKey,
  step: z.string().optional(),
  gone: z.boolean(),
  parts: z.array(
    z.object({
      step: z.string().optional(),
      name: z.string(),
      state: z.enum(["changed", "added", "gone"]),
      facts: z.array(DocumentFactChangeSchema),
    }),
  ),
});

/**
 * How a text stands to what it describes in this version (#571). An approval is one for the state of the step it was
 * given for: of several, one that fits the present state goes first, and `changes` is empty.
 */
export const DocumentStanding = z.object({
  /** What is different since the approval: the mark „Schritt seit der Freigabe geändert“. Always empty for a proposal's own text. */
  changes: z.array(DocumentTargetChangeSchema),
  /** Who said last that the text still holds („Gilt weiterhin“), when somebody did after the approval. */
  confirmation: DocumentApproval.nullable(),
  /** `false`: the text never belonged to a step, a process or a system, so there is nothing to compare. */
  comparable: z.boolean(),
  /** The owning department has no KeyUser: Experts confirm for it, and the text stays „Übernommen“ (ADR-0051 §4). */
  noKeyUser: z.boolean(),
  /**
   * What `confirmDocument` has to be sent, when the caller may confirm the text and there is something to confirm:
   * it stands for the text and the facts of this answer. `null` in every other case.
   */
  confirm: z.string().nullable(),
});

export type DocumentStanding = z.infer<typeof DocumentStanding>;

/**
 * Answer of `documentText`: the text of a document at a ref or commit. `text` is `null` for a document
 * with a `url` and for a file that is missing or cannot be read; then there is no approval either.
 */
export const DocumentTextResponse = z.object({
  document: DocumentKeySchema,
  /** The commit the ref stood at. */
  commit: CommitId,
  text: z.string().nullable(),
  pictures: z.array(DocumentPicture),
  /**
   * `null` for a text that a proposal adds or changes: nobody has let it in yet. For every other text of a
   * proposal it is the one of the version the proposal is for.
   */
  approval: DocumentApproval.nullable(),
  /** „Mit KI entworfen“: this very text came from a draft of the AI (#577). Left out by an older server. */
  aiDraft: z.boolean().optional(),
  /** The branch a proposal is for; `null` for every other ref. */
  target: RefName.nullable(),
  /** One entry for each `describes` line that relates to an element; none without an approval. */
  basis: z.array(DocumentBasis),
  standing: DocumentStanding,
});

export type DocumentTextResponse = z.infer<typeof DocumentTextResponse>;

/** At most this many versions in one answer, newest first. */
export const DOCUMENT_VERSIONS_MAX = 50;

/** One version of a document's text: the commit it came with on this ref's own line. */
export const DocumentVersion = z.object({
  commit: CommitId,
  at: IsoDateTime,
  /** The commit's author: of a merged proposal who merged it (`approval.writer` wrote it). */
  author: z.string().nullable(),
  /** The content id of the text (git's blob id of it as it is stored). */
  content: z.string(),
  /** The document's key in that version, which a rename may have changed since. Left out by a server before 0.6.1. */
  document: DocumentKeySchema.optional(),
  approval: DocumentApproval.nullable(),
  /** As in `DocumentTextResponse`. */
  aiDraft: z.boolean().optional(),
});

export type DocumentVersion = z.infer<typeof DocumentVersion>;

/**
 * Answer of `documentVersions`: the versions of the text, newest first, following the renames and moves
 * the app recorded. `complete` `false`: older ones were left out, or the document came from a place that
 * no recorded rename or move names, so its history before is not known.
 */
export const DocumentVersionsResponse = z.object({
  document: DocumentKeySchema,
  versions: z.array(DocumentVersion).max(DOCUMENT_VERSIONS_MAX),
  complete: z.boolean(),
});

export type DocumentVersionsResponse = z.infer<typeof DocumentVersionsResponse>;

/** Path of `documentLink`: the key a printed code holds. */
export const DocumentLinkParams = z.strictObject({ key: DocumentKeySchema });

/** The scenario a print came from (`erp-2027`), looked at beside `main`. */
export const DocumentLinkQuery = z.strictObject({ scenario: RefSlug.optional() });

export type DocumentLinkQuery = z.infer<typeof DocumentLinkQuery>;

/** Where a document is today: under which key, and the content id of its text (`null` for one without a text). */
export const DocumentPlace = z.object({
  ref: RefName,
  document: DocumentKeySchema,
  content: z.string().nullable(),
});

export type DocumentPlace = z.infer<typeof DocumentPlace>;

/**
 * Answer of `documentLink`: where the document a key once named is on `main` and in the scenario, following the
 * renames the app recorded since. `null` where it is no more, or not yet, and for a scenario that is gone.
 */
export const DocumentLinkResponse = z.object({
  main: DocumentPlace.nullable(),
  scenario: DocumentPlace.nullable(),
});

export type DocumentLinkResponse = z.infer<typeof DocumentLinkResponse>;

/** Path of `searchDocuments`: the version that is searched. */
export const DocumentSearchParams = z.strictObject({ ref: RefOrCommit });

/** At most this many characters are searched for: a pasted error message fits. */
export const DOCUMENT_SEARCH_LENGTH_MAX = 200;
/** At most this many hits in one answer. */
export const DOCUMENT_SEARCH_HITS_MAX = 50;

/** What somebody looks for in the documents of a version (#566). Sent in the body, since addresses are logged. */
export const DocumentSearchRequest = z.strictObject({
  query: z.string().max(DOCUMENT_SEARCH_LENGTH_MAX),
  /** Only these documents, as a filter of the page left them; absent: all of the version. */
  documents: z.array(DocumentKeySchema).max(10_000).optional(),
  /**
   * What the page shows already: searched and ranked like the others, but neither among the hits nor counted in
   * `total`, so `limit` counts only what is new.
   */
  without: z.array(DocumentKeySchema).max(10_000).optional(),
  limit: z.int().min(1).max(DOCUMENT_SEARCH_HITS_MAX).default(20),
});

export type DocumentSearchRequest = z.infer<typeof DocumentSearchRequest>;

/** A piece of a name or a passage; `found` where it holds a word that was searched. */
export const DocumentSearchPiece = z.object({ text: z.string(), found: z.boolean() });

export type DocumentSearchPiece = z.infer<typeof DocumentSearchPiece>;

/** One document found: its name and the passage with the words. */
export const DocumentSearchHit = z.object({
  document: DocumentKeySchema,
  name: z.array(DocumentSearchPiece),
  /** Whether its name alone has every word: these hits come first. */
  inName: z.boolean(),
  /** `null` when the text has none of the words, and for a document with a `url`. */
  passage: z.array(DocumentSearchPiece).nullable(),
});

export type DocumentSearchHit = z.infer<typeof DocumentSearchHit>;

/** Answer of `searchDocuments`, best hits first. */
export const DocumentSearchResponse = z.object({
  /** The commit the ref stood at. */
  commit: CommitId,
  hits: z.array(DocumentSearchHit).max(DOCUMENT_SEARCH_HITS_MAX),
  /** How many documents were found besides those of `without`, also beyond `limit`. */
  total: z.int().nonnegative(),
  /** `false`: no document has all the words, the hits have most of them. */
  everyWord: z.boolean(),
});

export type DocumentSearchResponse = z.infer<typeof DocumentSearchResponse>;

/** Path of `documentStates`. */
export const DocumentStatesParams = z.strictObject({ ref: RefOrCommit });

/**
 * Answer of `documentStates`: every document of the version that has a text here, by key. `proposed`: a proposal adds or
 * changes the text and nobody has let it in, also not in the scenario it was made from. `changed`: the mark „Schritt seit der Freigabe geändert“.
 */
export const DocumentStatesResponse = z.object({
  commit: CommitId,
  documents: z.array(
    z.object({
      document: DocumentKeySchema,
      state: z.enum([...DOCUMENT_APPROVAL_STATES, "proposed"]),
      changed: z.boolean(),
      /**
       * Nothing is recorded for the text yet and its history was not looked up, as right after a repository was adopted: `state` and `changed` are a guess, which
       * the page of the document may know better (#823). It is being looked up; asked again a little later, the answer has it.
       */
      unsure: z.literal(true).optional(),
      /** The approval came with the demo company: no person gave it (ADR-0049, update 2026-12-30), and whoever names its department says so. */
      demo: z.literal(true).optional(),
    }),
  ),
});

export type DocumentStatesResponse = z.infer<typeof DocumentStatesResponse>;

/**
 * How far a document is in the newer version of a comparison (#574), the first that applies: `elsewhere`, linked with `url`,
 * so nobody here can judge it; a text that is missing or cannot be read is `not-revised`; `waiting`, an open proposal for this version changes it; `not-revised`, it shows the mark of
 * #571, and since the older version its text is the same and nobody confirmed it; `step-changed`, it shows the mark although
 * somebody did; `taken-over`, no mark, but the department has not confirmed the text; `ready`, approved and no mark.
 */
export const AFFECTED_DOCUMENT_STATES = [
  "not-revised",
  "step-changed",
  "waiting",
  "taken-over",
  "ready",
  "elsewhere",
] as const;

export const AffectedDocumentState = z.enum(AFFECTED_DOCUMENT_STATES);

export type AffectedDocumentState = z.infer<typeof AffectedDocumentState>;

const DocumentKindSchema = z.enum(DOCUMENT_KINDS);
const OrgKeySchema = z.custom<OrgKey>((value) => isElementKey(value, "org"));
const ProcessKeySchema = z.custom<ProcessKey>((value) => isElementKey(value, "process"));

/** Why a document is in the list (`AffectedDocumentReason` of `@c4visual/model`). */
export const AffectedDocumentReasonSchema = z.discriminatedUnion("reason", [
  z.object({ reason: z.literal("added") }),
  z.object({ reason: z.literal("removed") }),
  z.object({ reason: z.literal("text") }),
  z.object({ reason: z.literal("no-text") }),
  z.object({ reason: z.literal("base-text"), document: DocumentKeySchema }),
  z.object({ reason: z.literal("facts"), changes: z.array(DocumentTargetChangeSchema) }),
  z.object({ reason: z.literal("element"), target: AnyElementKey, name: z.string() }),
]);

/** Beside a state, each only where it holds, as in `DocumentStatesResponse`: it is a guess for now; the only approval came with the demo company. */
const stateMarks = {
  unsure: z.literal(true).optional(),
  demo: z.literal(true).optional(),
};

export const AffectedDocumentSchema = z.object({
  /** Its key in the newer version; the former one once it is removed. */
  document: DocumentKeySchema,
  name: z.string(),
  documentKind: DocumentKindSchema.optional(),
  /** Absent for a document of the catalog. */
  department: OrgKeySchema.optional(),
  /** The department's name, also when the change removed it. */
  departmentName: z.string().optional(),
  /** What it is about, with the names of the newer version, or the former ones of what is gone. */
  places: z.array(
    z.object({
      target: AnyElementKey,
      name: z.string(),
      step: z.string().optional(),
      stepName: z.string().optional(),
    }),
  ),
  reasons: z.array(AffectedDocumentReasonSchema),
  /** `null` for a document that was removed: those come last. */
  state: AffectedDocumentState.nullable(),
  ...stateMarks,
  /** The open proposal that changes it, for `waiting`; `null` on the list of the proposal itself. */
  proposal: ProposalNumber.nullable(),
});

export type AffectedDocumentEntry = z.infer<typeof AffectedDocumentSchema>;

/** A process that is new, whose steps changed, or that lacks a work instruction only since this change (`uncovered`). */
export const AffectedProcessSchema = z.object({
  process: ProcessKeySchema,
  name: z.string(),
  department: OrgKeySchema,
  change: z.enum(["added", "changed", "uncovered"]),
  /** On a value stream and without a work instruction, whatever is chosen about the warnings (ADR-0050). */
  instructionMissing: z.boolean(),
  /** `review_status` as the model holds it. */
  reviewStatus: z.string().nullable(),
  testCases: z.array(
    z.object({
      document: DocumentKeySchema,
      name: z.string(),
      state: AffectedDocumentState,
      ...stateMarks,
    }),
  ),
});

export type AffectedProcessEntry = z.infer<typeof AffectedProcessSchema>;

/**
 * Answer of `affectedDocuments`: the documents that a change touches, why, and how far each is. A help for the project
 * team, no finding: nothing is blocked by it.
 */
export const AffectedDocumentsResponse = z.object({
  /** The commits compared: `from` is the branch point in `fork` mode. */
  from: CommitId,
  fromCommittedAt: IsoDateTime,
  commit: CommitId,
  documents: z.array(AffectedDocumentSchema),
  processes: z.array(AffectedProcessSchema),
  /** Of how many of these documents the state is a guess for now, as in `DocumentStatesResponse`; absent: of none. */
  unsure: z.int().positive().optional(),
});

export type AffectedDocumentsResponse = z.infer<typeof AffectedDocumentsResponse>;

/** The commit that brought a change, and the proposal it merged. */
export const DocumentChangeOrigin = z.object({
  commit: CommitId,
  at: IsoDateTime,
  proposal: ProposalNumber.nullable(),
});

export type DocumentChangeOrigin = z.infer<typeof DocumentChangeOrigin>;

/**
 * Answer of `documentChangeOrigins`: since when each change of `DocumentStanding.changes` is there. `origin` `null`: not
 * found in as many versions as are looked at, so only „since the approval“ can be said.
 */
export const DocumentChangeOriginsResponse = z.object({
  document: DocumentKeySchema,
  commit: CommitId,
  origins: z.array(
    z.object({
      target: AnyElementKey,
      /** The step the `describes` line names, and the step that changed. */
      step: z.string().optional(),
      part: z.string().optional(),
      /** Absent for a step that is new or gone. */
      fact: z.enum(DOCUMENT_FACT_KINDS).optional(),
      origin: DocumentChangeOrigin.nullable(),
    }),
  ),
});

export type DocumentChangeOriginsResponse = z.infer<typeof DocumentChangeOriginsResponse>;

/** Path of `confirmDocument`: `main` or a scenario. */
export const ConfirmDocumentParams = z.strictObject({ ref: WritableRef, key: DocumentKeySchema });

/** „Gilt weiterhin“: what was shown (`DocumentStanding.confirm`), so nothing that changed since is confirmed. */
export const ConfirmDocumentRequest = z.strictObject({
  confirm: z.string().min(1).max(200),
});

export type ConfirmDocumentRequest = z.infer<typeof ConfirmDocumentRequest>;

/** Answer of `confirmDocument`: who stands behind the text now. */
export const ConfirmDocumentResponse = z.object({
  document: DocumentKeySchema,
  commit: CommitId,
  approval: DocumentApproval,
  confirmation: DocumentApproval.nullable(),
});

export type ConfirmDocumentResponse = z.infer<typeof ConfirmDocumentResponse>;

/**
 * `details` of a 409 `conflict` of `confirmDocument`: the text or what it describes `changed` since the page was
 * loaded, or the document has no text here (`no-text`). Nothing was recorded.
 */
export const DocumentConfirmRefusedDetails = z.object({ reason: z.enum(["changed", "no-text"]) });

export type DocumentConfirmRefusedDetails = z.infer<typeof DocumentConfirmRefusedDetails>;
