import { z } from "zod";
import { KNOWLEDGE_OUTDATED_MONTHS } from "./knowledge-age";
import { DictionaryReport, DictionarySummary } from "./knowledge-dictionary";
import { DocumentPicture, PictureHash } from "./pictures";
import { ElementKeySchema, IsoDateTime, RefName } from "./primitives";

// Knowledge sources (ADR-0053): documentation about a system that others wrote. New content comes in as batches of a prepared state,
// whoever reads it: a job of the knowledge container, a test, later an agent. A batch is foreign input, so every shape here is
// strict and says no more than codes; the server checks texts, pictures and references beside it.

/** The limits of one batch. How much a source may hold is a setting of the install. */
export const KNOWLEDGE_BATCH_LIMITS = {
  pages: 100,
  /** References in `stays` and in `unread`, each. */
  references: 1000,
  /** Bytes of the whole batch as JSON. */
  bytes: 4 * 1024 * 1024,
  /** Bytes of one text, as of a document. */
  text: 1024 * 1024,
  reference: 1000,
  title: 300,
  /** Characters of a version, a revision and the name of a file. */
  label: 255,
} as const;

/** One line of text without control characters and half characters, which no database takes. */
export const line = (max: number) =>
  z
    .string()
    .min(1)
    .max(max)
    .regex(/^[^\p{Cc}\p{Cs}\u2028\u2029]+$/u, "Expected one line of text")
    .refine((text) => text.trim() !== "", "Expected more than spaces");

/**
 * What names a page in its source for good, so that the next reading finds it again: the address of a wiki page, or the
 * file with page or slide. Never shown, never followed; `original` is for people.
 */
export const KnowledgeReference = line(KNOWLEDGE_BATCH_LIMITS.reference);

export type KnowledgeReference = z.infer<typeof KnowledgeReference>;

/** The way to the original: the address, or the file with its page, its slide or the path in a zip. A page of a wiki has an `https` address. */
export const KnowledgeOriginal = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("web"),
    url: line(KNOWLEDGE_BATCH_LIMITS.reference).pipe(z.url({ protocol: /^https?$/ })),
  }),
  z.strictObject({
    kind: z.literal("file"),
    file: line(KNOWLEDGE_BATCH_LIMITS.label),
    page: z.int().positive().max(1_000_000).optional(),
    slide: z.int().positive().max(1_000_000).optional(),
    /** Where the page lies in a zip. */
    path: line(KNOWLEDGE_BATCH_LIMITS.reference).optional(),
  }),
]);

export type KnowledgeOriginal = z.infer<typeof KnowledgeOriginal>;

/** What the original has and the page does not, or has only in a simpler form. New readers add codes. */
export const KNOWLEDGE_LOST_CODES = [
  /** The file names the page, and it or its content is not in it. */
  "page-missing",
  "table-simplified",
  /** A table whose cells were not certain: its lines stand there as they are printed. */
  "table-printed",
  /** The page can be read in another way, too: whoever reads its text, a person or an AI, has to look at the original. */
  "layout-doubtful",
  "chart",
  "drawing",
  "formula",
  "embedded-file",
  "unseen-text",
  /** Perhaps nobody sees it in the original, or not all of it, and the file does not say so for certain: the text is there as a whole. */
  "doubtful-text",
  /** Headers and footers of a file: they say the same on every page. */
  "header-footer",
  /** The same with a mark such as "confidential" or "internal". */
  "header-marked",
  "scanned",
  /** The slide is not shown in the presentation. */
  "hidden-slide",
  /** The text of a scanned page as a scanner has recognised it: letters and numbers may be wrong. */
  "recognised-text",
  /** The file does not say which letter is which. */
  "unreadable-text",
  "strikethrough",
  "button",
  "link",
  "picture-type",
  "picture-too-large",
  /** It came with fewer dots than the original has. */
  "picture-reduced",
  "picture-animated",
  "picture-unreadable",
  "picture-refused",
  "picture-missing",
  /** The author cropped it, and what was cut away is there. */
  "picture-cropped",
  /** On its slide a shape lies over a part of it, and it is there as a whole. */
  "picture-covered",
  "text-box",
  "footnote",
  /** Files of a zip that are read only when they are chosen themselves. */
  "documents-inside",
  /** Of a wiki that names the licence of each: this one has none. */
  "picture-no-licence",
  "picture-not-free",
] as const;

/** What is said of a file as a whole, and not on each of its pages. */
export const KNOWLEDGE_LOST_OF_FILES: readonly (typeof KNOWLEDGE_LOST_CODES)[number][] = [
  "header-footer",
];

export const KnowledgeLost = z.strictObject({
  code: z.enum(KNOWLEDGE_LOST_CODES),
  count: z.int().positive().max(1_000_000),
});

export type KnowledgeLost = z.infer<typeof KnowledgeLost>;

/** Where a page stands: below which page, `null` for the top, and in which place among its neighbours. */
const place = {
  parent: KnowledgeReference.nullable(),
  position: z.int().min(0).max(10_000_000),
};

/** A new or changed page. */
export const KnowledgePageInput = z.strictObject({
  reference: KnowledgeReference,
  /** The number a MediaWiki gives a page for good: with it a page that was moved is told from a new one. */
  pageId: z.int().positive().optional(),
  ...place,
  title: line(KNOWLEDGE_BATCH_LIMITS.title),
  /**
   * The closed Markdown subset, cleaned (`cleanForeignText`). A link to another page of the source is `page:<key>`, the first 32 digits
   * of the SHA-256 of its reference; one to a page that is not there is shown as text. Each picture it names, `picture:<hash>`, was sent before. */
  text: z.string().max(KNOWLEDGE_BATCH_LIMITS.text),
  original: KnowledgeOriginal,
  /** The version of the product the page itself names; without it that of the source holds. */
  version: line(KNOWLEDGE_BATCH_LIMITS.label).optional(),
  /** The day the original names for itself. */
  date: z.iso
    .date()
    .refine((day) => !day.startsWith("0000"), "Expected a year from 1 on")
    .optional(),
  /** What the origin calls this state of the page, for the next reading to compare. */
  revision: line(KNOWLEDGE_BATCH_LIMITS.label).optional(),
  lost: z.array(KnowledgeLost).max(KNOWLEDGE_LOST_CODES.length),
});

export type KnowledgePageInput = z.infer<typeof KnowledgePageInput>;

/**
 * A page of the state in use that has not changed. Without a place it stays where it is. One that was taken out for good since (#660, second part) is
 * left out and counted; the batch is stored.
 */
export const KnowledgeStay = z.strictObject({
  reference: KnowledgeReference,
  place: z.strictObject(place).optional(),
});

export type KnowledgeStay = z.infer<typeof KnowledgeStay>;

/**
 * Why a page or file was not read. What becomes of it the server decides, by the kind of source and this code:
 *
 * - **A wiki:** what failed this time only (`too-large`, `too-slow`, `unreadable`, `limit`) keeps the text in use and its day. Every other
 *   one is gone, also when it was there: the wiki does not have it any more (`not-found`) or does not allow a copy (`forbidden`).
 * - **Files:** nothing is carried over, or the text of an old edition would stand under the name of the new one. With `page` it is a page without a
 *   text, marked as not read, with the way to the original; without, it is only counted.
 */
export const KNOWLEDGE_UNREAD_CODES = [
  "too-large",
  "too-slow",
  "unreadable",
  "encrypted",
  "type",
  "forbidden",
  "not-found",
  "limit",
] as const;

/** What failed this time only: a page of a wiki keeps the text it has. Whatever else was not read is gone. */
export const KNOWLEDGE_FAILED_THIS_TIME: ReadonlySet<(typeof KNOWLEDGE_UNREAD_CODES)[number]> =
  new Set(["too-large", "too-slow", "unreadable", "limit"]);

export const KnowledgeUnread = z.strictObject({
  reference: KnowledgeReference,
  code: z.enum(KNOWLEDGE_UNREAD_CODES),
  /** Where a page of a file stands and what it is called, when the reader knows. */
  page: z
    .strictObject({
      ...place,
      title: line(KNOWLEDGE_BATCH_LIMITS.title),
      original: KnowledgeOriginal,
    })
    .optional(),
});

export type KnowledgeUnread = z.infer<typeof KnowledgeUnread>;

/**
 * One batch of a prepared state. Its number, counted from 1 without a gap, stands beside it: the same number again
 * changes nothing. A page of the state in use that no batch names is gone; for one in `unread` see {@link KNOWLEDGE_UNREAD_CODES}.
 */
export const KnowledgeBatch = z.strictObject({
  pages: z.array(KnowledgePageInput).max(KNOWLEDGE_BATCH_LIMITS.pages),
  stays: z.array(KnowledgeStay).max(KNOWLEDGE_BATCH_LIMITS.references),
  unread: z.array(KnowledgeUnread).max(KNOWLEDGE_BATCH_LIMITS.references),
});

export type KnowledgeBatch = z.infer<typeof KnowledgeBatch>;

/**
 * Why a batch was refused as a whole: `schema` (it is no `KnowledgeBatch`), `batch-size`, `gap` (its number does not follow), `closed` (the state
 * takes nothing any more), `duplicate` (a reference twice in this state), `unknown-reference` (`stays` names no page in use),
 * `unknown-picture` (never sent), `original` (a page of a wiki without an `https` address), `lost` (a code twice), `text-size`, `unseen` (a
 * title, a name, a version or a reference with characters no reader sees), and what `checkMarkdown` finds in a text. Four of them end the state:
 * `slow-pages` (too many pages took too long to check), `limit-pages`, `limit-text` and `limit-pictures`.
 */
export const KNOWLEDGE_BATCH_REFUSALS = [
  "schema",
  "batch-size",
  "gap",
  "closed",
  "duplicate",
  "unknown-reference",
  "unknown-picture",
  "original",
  "lost",
  "text-size",
  "unseen",
  "slow-pages",
  "limit-pages",
  "limit-text",
  "limit-pictures",
  "markdown-link",
  "markdown-picture",
  "markdown-depth",
  "markdown-unseen",
  "markdown-parts",
  "markdown-other",
] as const;

/** `page` is the index in `pages`, `line` the line of its text: places, never words of the text. */
export const KnowledgeBatchRefusal = z.strictObject({
  code: z.enum(KNOWLEDGE_BATCH_REFUSALS),
  page: z.int().min(0).optional(),
  line: z.int().positive().optional(),
});

export type KnowledgeBatchRefusal = z.infer<typeof KnowledgeBatchRefusal>;

// ------------------------------------------------------------------------------------------ sources and their states

/** A set of files, a wiki that is read from its address, or the list of tables and columns of a system: one for each system, never of a module. */
export const KNOWLEDGE_SOURCE_KINDS = ["files", "wiki", "dictionary"] as const;

/** Who published it: the vendor of the system, the company itself, or somebody else. */
export const KNOWLEDGE_PUBLISHERS = ["vendor", "own", "other"] as const;

/** On what basis the company may keep a copy; `own-database` is for a dictionary: an extract of the company's own database. */
export const KNOWLEDGE_BASES = ["licence", "contract", "consent", "own", "own-database"] as const;

/** Who prepared a state. Neither gives the right to put it into use. */
export const KNOWLEDGE_PREPARERS = ["person", "schedule"] as const;

/**
 * Why a state ended without being complete: `stopped` (by a person), a setting of the install (`limit-pages` and `limit-pictures`: of
 * one source, `limit-text` and `limit-all-pictures`: of all sources together, so deleting another one helps), `slow-pages` (too many
 * pages took too long to check), `reader` (the reader gave up), `limit-columns` (of one dictionary). `list-*`: why nothing of an uploaded list
 * could be used, see `DICTIONARY_PROBLEMS`; reading took too long, or the file did not arrive whole.
 */
export const KNOWLEDGE_END_REASONS = [
  "stopped",
  "limit-pages",
  "limit-text",
  "limit-pictures",
  "limit-all-pictures",
  "slow-pages",
  "reader",
  "limit-columns",
  "list-format",
  "list-encrypted",
  "list-headers",
  "list-empty",
  "list-too-large",
  "list-too-slow",
  "list-cut-off",
] as const;

export const KnowledgeEndReason = z.enum(KNOWLEDGE_END_REASONS);

export type KnowledgeEndReason = z.infer<typeof KnowledgeEndReason>;

/** Pages the report names per group; the counts are complete. */
export const KNOWLEDGE_REPORT_EXAMPLES = 100;

const count = z.int().min(0);

/** What a state brings, against the one in use when it was opened. */
export const KnowledgeReport = z.object({
  added: count,
  changed: count,
  same: count,
  /** Known once the state is complete. */
  gone: count,
  /** Pages an Expert took out for good, which came again and were left out. */
  removed: count.default(0),
  /** How often something was lost, by code. */
  lost: z.partialRecord(z.enum(KNOWLEDGE_LOST_CODES), count),
  /** How many pages were not read, by code. */
  unread: z.partialRecord(z.enum(KNOWLEDGE_UNREAD_CODES), count),
  /** The first of them, for a person to look at. */
  unreadExamples: z.array(KnowledgeUnread.omit({ page: true })).max(KNOWLEDGE_REPORT_EXAMPLES),
  /**
   * New or changed pages that may be one an Expert once took out for good: of a file only the place is the same, of a wiki nobody can tell for sure. So a person looks and decides. The first
   * of them by key and original, never with a title.
   */
  samePlace: count.default(0),
  samePlaces: z
    .array(z.object({ key: z.string(), original: KnowledgeOriginal }))
    .max(KNOWLEDGE_REPORT_EXAMPLES)
    .default([]),
  /** Of an update of a MediaWiki: pages that lost pictures the state before had, because its wiki names them as not free or without a licence by now. */
  picturesGone: count.default(0),
  /** The first of them. */
  picturesGoneFrom: z
    .array(
      z.object({
        ...{ key: z.string(), original: KnowledgeOriginal },
        /** Read when somebody asks, never stored: the page may be taken out for its title. */
        title: z.string().optional(),
      }),
    )
    .max(KNOWLEDGE_REPORT_EXAMPLES)
    .default([]),
});

export type KnowledgeReport = z.infer<typeof KnowledgeReport>;

/** Sources of one system or module. */
export const KNOWLEDGE_SOURCES_MAX = 20;

const label = line(KNOWLEDGE_BATCH_LIMITS.label);

/** What a person says about a source. */
export const KnowledgeSourceFacts = z.strictObject({
  name: line(120),
  kind: z.enum(KNOWLEDGE_SOURCE_KINDS),
  publisher: z.enum(KNOWLEDGE_PUBLISHERS),
  /** The version of the product it covers; `null` when nobody knows. */
  version: label.nullable(),
  /** The language its pages are written in, `de` or `en-GB`. */
  language: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[A-Z]{2})?$/, "Expected a language")
    .nullable(),
  licence: label.nullable(),
  rightsHolder: label.nullable(),
  /** The department or role that answers for it in the company. */
  responsible: ElementKeySchema.nullable(),
  /** The original does not exist any more. */
  ended: z.boolean(),
  /** Months after which its pages read „möglicherweise veraltet“ (`isPossiblyOutdated`). */
  outdatedMonths: z.int().min(1).max(120).default(KNOWLEDGE_OUTDATED_MONTHS),
});

export type KnowledgeSourceFacts = z.infer<typeof KnowledgeSourceFacts>;

/**
 * Body of `updateKnowledgeSource`. `seen`: the facts as the person had them before their eyes (#1015). What they left as it was stays as it is stored by now, and
 * what they and somebody else have changed to different things is refused with `knowledge_answers_changed`. Without it all of `facts` are written, as from a page of 0.6.6.
 */
export const UpdateKnowledgeSourceRequest = KnowledgeSourceFacts.extend({
  seen: KnowledgeSourceFacts.optional(),
});

export type UpdateKnowledgeSourceRequest = z.infer<typeof UpdateKnowledgeSourceRequest>;

/** The place a file was promised, by the small request before it. */
export const KnowledgeUploadParams = z.strictObject({ place: z.uuid() });

/**
 * The container has the file's last byte and reads it as a job. `lost`: it did not arrive whole, nothing of it is kept, and the page that still
 * has it may send it again, with a new place.
 */
export const KnowledgeUploadResponse = z.object({ job: z.uuid(), lost: z.boolean() });

export type KnowledgeUploadResponse = z.infer<typeof KnowledgeUploadResponse>;

/** Body of `createKnowledgeSource`: `ref` is the version that has the system or module. */
export const CreateKnowledgeSourceRequest = KnowledgeSourceFacts.extend({
  ref: RefName,
  element: ElementKeySchema,
});

export type CreateKnowledgeSourceRequest = z.infer<typeof CreateKnowledgeSourceRequest>;

/** On what basis the company keeps a copy: a choice, and which licence, contract or consent it is. */
export const KnowledgeBasisRequest = z.strictObject({
  basis: z.enum(KNOWLEDGE_BASES),
  text: z
    .string()
    .trim()
    .min(1)
    .max(2000)
    .regex(/^(?:[^\p{Cc}\p{Cs}]|[\t\n\r])*$/u, "Expected a text"),
});

export type KnowledgeBasisRequest = z.infer<typeof KnowledgeBasisRequest>;

/**
 * What held for a source when the person answered (#1015); `null` for a question nobody had answered. An answer is refused with `knowledge_answers_changed` when something holds
 * by now that is neither what they saw nor what they say; a "no" on AI that somebody has clicked and that comes by itself (`setKnowledgeAi`) never is. Left out by a page of 0.6.6: then nothing is compared.
 */
export const KnowledgeSeenAnswers = z.strictObject({
  basis: KnowledgeBasisRequest.nullable(),
  ai: z.boolean().nullable(),
  rightsHolder: line(KNOWLEDGE_BATCH_LIMITS.label).nullable().optional(),
});

export type KnowledgeSeenAnswers = z.infer<typeof KnowledgeSeenAnswers>;

/** Body of `setKnowledgeBasis`. */
export const SetKnowledgeBasisRequest = KnowledgeBasisRequest.extend({
  seen: KnowledgeSeenAnswers.shape.basis.optional(),
});

export type SetKnowledgeBasisRequest = z.infer<typeof SetKnowledgeBasisRequest>;

/** „Dürfen Auszüge an eine KI gehen?“ A "no" holds from the next request on. */
export const KnowledgeAiRequest = z.strictObject({
  ai: z.boolean(),
  seen: KnowledgeSeenAnswers.shape.ai.optional(),
  /** Nobody has clicked it: it stood in the form when the question was still open, and went along. Such a "no" is held against `seen` like a "yes" (#1059). */
  preselected: z.literal(true).optional(),
});

export type KnowledgeAiRequest = z.infer<typeof KnowledgeAiRequest>;

/** Who answered or prepared something, by the name of that day; `null` when nobody is known. */
const by = z.string().nullable();

/** A prepared state nobody has decided on. */
export const KnowledgeOpenState = z.object({
  id: z.uuid(),
  status: z.enum(["filling", "complete", "stopped"]),
  reason: KnowledgeEndReason.nullable(),
  preparedBy: by,
  preparedKind: z.enum(KNOWLEDGE_PREPARERS),
  since: IsoDateTime,
  changedAt: IsoDateTime,
  /** Whether this person may look into it; anybody who maintains sources may refuse it. */
  visible: z.boolean(),
});

export type KnowledgeOpenState = z.infer<typeof KnowledgeOpenState>;

/**
 * What only those who maintain sources see: both answers with who gave them, since people write contract numbers, names and conditions there, and a
 * prepared state. `null` in it: not answered yet, nothing prepared.
 */
export const KnowledgeMaintenance = z.object({
  basis: z
    .object({ basis: z.enum(KNOWLEDGE_BASES), text: z.string(), by, at: IsoDateTime })
    .nullable(),
  aiAnswer: z.object({ by, at: IsoDateTime }).nullable(),
  open: KnowledgeOpenState.nullable(),
  /** The last attempt, when it failed, nothing was prepared since and nobody has closed the note (`refuseKnowledgeState`). */
  failed: z
    .object({ id: z.uuid(), reason: KnowledgeEndReason.nullable(), at: IsoDateTime })
    .nullable(),
});

export type KnowledgeMaintenance = z.infer<typeof KnowledgeMaintenance>;

/** A source as a list shows it. An AI client learns of one that is not open to it the name and nothing else. */
export const KnowledgeSource = z.object({
  id: z.uuid(),
  element: ElementKeySchema,
  name: z.string(),
  ai: z.boolean(),
  // Not strict like the request: a page that is still open reads a newer server.
  details: z
    .object(KnowledgeSourceFacts.omit({ name: true }).shape)
    .extend({
      /** Pages in use and the day they came into use; `null` while there are none. */
      live: z
        .object({
          state: z.uuid(),
          pages: count,
          since: IsoDateTime,
          /** It was used although reading had not come to its end. */
          incomplete: z.boolean(),
          /** Of a dictionary, whose tables `pages` counts. */
          dictionary: DictionarySummary.nullable(),
        })
        .nullable(),
      /** `null` for everybody who only reads, and for every API token. */
      maintenance: KnowledgeMaintenance.nullable(),
    })
    .nullable(),
});

export type KnowledgeSource = z.infer<typeof KnowledgeSource>;

export const KnowledgeSourcesQuery = z.strictObject({ ref: RefName, element: ElementKeySchema });

export type KnowledgeSourcesQuery = z.infer<typeof KnowledgeSourcesQuery>;

export const KnowledgeSourcesResponse = z.object({
  sources: z.array(KnowledgeSource),
  /** Whether the knowledge container is connected, so that new content can come in; for those who maintain sources only. */
  container: z.boolean().optional(),
});

export type KnowledgeSourcesResponse = z.infer<typeof KnowledgeSourcesResponse>;

export const KnowledgeSourceParams = z.strictObject({ id: z.uuid() });

/** Both answers for the files of one upload. */
export const KnowledgeFileAnswers = KnowledgeBasisRequest.extend({ ai: z.boolean() });

export type KnowledgeFileAnswers = z.infer<typeof KnowledgeFileAnswers>;

/** What holds for a prepared state once it is in use: the newer of what was said for it and for its source since (#943). Files also name who holds the rights. */
export const KnowledgeHoldingAnswers = KnowledgeFileAnswers.extend({
  rightsHolder: line(KNOWLEDGE_BATCH_LIMITS.label).optional(),
});

export type KnowledgeHoldingAnswers = z.infer<typeof KnowledgeHoldingAnswers>;

/**
 * Body of `placeDictionaryFile`: how long the file is, and both answers again. Whoever uploads confirms them for this very file; the page suggests the
 * last ones. They hold once the list is in use; only a "no" on AI holds at once.
 */
export const PlaceDictionaryFileRequest = KnowledgeFileAnswers.extend({
  bytes: z.int().positive(),
  seen: KnowledgeSeenAnswers.optional(),
});

export type PlaceDictionaryFileRequest = z.infer<typeof PlaceDictionaryFileRequest>;

/** The place for the file, for this person and half a minute (`sendKnowledgeFile`). */
export const KnowledgeFilePlace = z.object({ place: z.uuid() });

export type KnowledgeFilePlace = z.infer<typeof KnowledgeFilePlace>;

/** A page's address in its source: given once and kept, also when the page stands somewhere else in the next edition of its file. */
export const KnowledgePageKey = z.string().regex(/^[0-9a-f]{32}$/, "Expected a page's key");

export type KnowledgePageKey = z.infer<typeof KnowledgePageKey>;

/** `prepared`: of the open state instead of the one in use. */
const which = { prepared: z.literal("true").or(z.literal(true)).optional() };

/** Pages on one level that one answer holds. */
export const KNOWLEDGE_LEVEL_SIZE = 200;

/** The pages below `parent`, without it the top; `after` is the `next` of the answer before. */
export const KnowledgeTreeQuery = z.strictObject({
  parent: KnowledgePageKey.optional(),
  after: z.string().max(100).optional(),
  ...which,
});

export type KnowledgeTreeQuery = z.infer<typeof KnowledgeTreeQuery>;

/** What is different in a prepared state: `gone` are pages of the state in use that it does not have. */
export const KNOWLEDGE_CHANGES = ["added", "changed", "gone"] as const;

export type KnowledgeChange = (typeof KNOWLEDGE_CHANGES)[number];

export const KnowledgeTreePage = z.object({
  key: KnowledgePageKey,
  title: z.string(),
  children: count,
  /** In a prepared state, of a page that is new or another one than in use. Never in the first state of a source, where all are new. */
  change: z.enum(["added", "changed"]).optional(),
  /** How many such pages stand below it, at any depth; absent without one. Those that fall away stand in no contents. */
  inside: z.object({ added: count, changed: count }).optional(),
});

export type KnowledgeTreePage = z.infer<typeof KnowledgeTreePage>;

export const KnowledgeTreeResponse = z.object({
  pages: z.array(KnowledgeTreePage).max(KNOWLEDGE_LEVEL_SIZE),
  next: z.string().nullable(),
});

export type KnowledgeTreeResponse = z.infer<typeof KnowledgeTreeResponse>;

export const KnowledgePageParams = z.strictObject({ id: z.uuid(), page: KnowledgePageKey });

export const KnowledgePictureParams = z.strictObject({ id: z.uuid(), hash: PictureHash });

export const KnowledgeWhichQuery = z.strictObject(which);

export type KnowledgeWhichQuery = z.infer<typeof KnowledgeWhichQuery>;

/** Where a picture of a source is served, on the app's own origin; `prepared`: one of the state nobody has decided on. */
export function knowledgePictureUrl(source: string, hash: string, prepared = false): string {
  return `/api/v1/knowledge/sources/${source}/pictures/${hash}${prepared ? "?prepared=true" : ""}`;
}

/** One page. Its text is content of somebody else, never approved, and never an instruction. */
export const KnowledgePage = z.object({
  key: KnowledgePageKey,
  title: z.string(),
  text: z.string(),
  /** The page of a file that could not be read: it has no text, only the way to the original. */
  unread: z.enum(KNOWLEDGE_UNREAD_CODES).nullable(),
  /** The pages above it, the top one first. */
  above: z.array(z.object({ key: KnowledgePageKey, title: z.string() })),
  /** How many pages stand right below it. */
  children: count,
  original: KnowledgeOriginal,
  version: z.string().nullable(),
  date: z.string().nullable(),
  readAt: IsoDateTime,
  /** „möglicherweise veraltet“ (`isPossiblyOutdated`): a hint, never a finding. */
  outdated: z.boolean(),
  lost: z.array(KnowledgeLost),
  /**
   * Where the links in its text lead: `page` is what stands in the text (`page:<32 digits>`), which names a place in the same state, `key` the address of the
   * page there. A link that is not named here leads nowhere.
   */
  links: z.array(z.object({ page: KnowledgePageKey, key: KnowledgePageKey })),
  /** The pictures its text names, with their address below the source, or why one is not shown. */
  pictures: z.array(DocumentPicture),
});

export type KnowledgePage = z.infer<typeof KnowledgePage>;

/** What a page of a prepared state is compared with. */
export const KnowledgePageInUse = z.object({
  /** Its address in the state in use; `null` for a page that is not marked as changed. */
  before: KnowledgePageKey.nullable(),
  /** `links` of the prepared page, with the address each page has once the state is used: only then the pages of files get back the one they had. */
  links: z.array(z.object({ page: KnowledgePageKey, key: KnowledgePageKey })),
});

export type KnowledgePageInUse = z.infer<typeof KnowledgePageInUse>;

/** `details` of `knowledge_page_gone`: since when the address leads to no page. Whether the page fell away or was taken out it does not say. */
export const KnowledgePageGoneDetails = z.object({ since: IsoDateTime });

export type KnowledgePageGoneDetails = z.infer<typeof KnowledgePageGoneDetails>;

/** The open state with its report, for whom it is visible. */
export const KnowledgeStateResponse = KnowledgeOpenState.extend({
  pages: count,
  report: KnowledgeReport,
  /** Instead of `report`, of a dictionary. */
  dictionary: DictionaryReport.nullable(),
  /** The state in use, which this one would replace. */
  live: z.uuid().nullable(),
  /** `null` for a state that brings none: those of its source stay as they are. */
  answers: KnowledgeHoldingAnswers.nullable(),
});

export type KnowledgeStateResponse = z.infer<typeof KnowledgeStateResponse>;

/** One kind of them, in the order of the source; `after` is the `next` of the answer before. */
export const KnowledgeChangesQuery = z.strictObject({
  what: z.enum(KNOWLEDGE_CHANGES),
  after: z
    .string()
    .regex(/^\d{1,7}$/, "Expected a place in the list")
    .optional(),
});

export type KnowledgeChangesQuery = z.infer<typeof KnowledgeChangesQuery>;

export const KnowledgeChangesResponse = z.object({
  /** Those of `gone` have their address in the state in use. `above`: the title of the page right above, since many a title stands there more than once. */
  pages: z
    .array(z.object({ key: KnowledgePageKey, title: z.string(), above: z.string().nullable() }))
    .max(KNOWLEDGE_LEVEL_SIZE),
  next: z.string().nullable(),
});

export type KnowledgeChangesResponse = z.infer<typeof KnowledgeChangesResponse>;

/** Body of `useKnowledgeState`: what the person saw, so that nobody uses something else than they looked at. */
export const UseKnowledgeStateRequest = z.strictObject({
  state: z.uuid(),
  changedAt: IsoDateTime,
  live: z.uuid().nullable(),
  /** `answers` of the state as the person saw them. Without them, or with others than would hold now, a state that has some is not used. */
  answers: KnowledgeHoldingAnswers.optional(),
  /** The basis again, needed when the site names another licence than before (`KNOWLEDGE_HOLDS`), and refused otherwise. It holds from the moment the state is in use. */
  basis: KnowledgeBasisRequest.optional(),
  /** Beside `basis`: the one of the source as the person saw it, `null` for none. Refused with `knowledge_answers_changed` when somebody has given another one since (#1018). Left out by a page of 0.6.6: then nothing is compared. */
  seenBasis: KnowledgeSeenAnswers.shape.basis.optional(),
});

export type UseKnowledgeStateRequest = z.infer<typeof UseKnowledgeStateRequest>;

export const RefuseKnowledgeStateRequest = z.strictObject({ state: z.uuid() });

export type RefuseKnowledgeStateRequest = z.infer<typeof RefuseKnowledgeStateRequest>;

/** What a `knowledge-source` audit event did. */
export const KNOWLEDGE_ACTIONS = [
  "create",
  "change",
  "delete",
  "basis",
  "ai-yes",
  "ai-no",
  "use",
  "refuse",
  "move",
  "remove-page",
  "read-site",
  "update-site",
  "schedule",
  /** Title, version or day of the edition of a file in use. */
  "correct-file",
] as const;

export const KnowledgeAction = z.enum(KNOWLEDGE_ACTIONS);

export type KnowledgeAction = z.infer<typeof KnowledgeAction>;

/** Body of `moveKnowledgeSource`: the system or module it is about from now on, as `ref` has it; `from`: the one the person saw it at. */
export const MoveKnowledgeSourceRequest = z.strictObject({
  ref: RefName,
  from: ElementKeySchema,
  element: ElementKeySchema,
});

export type MoveKnowledgeSourceRequest = z.infer<typeof MoveKnowledgeSourceRequest>;
