import { z } from "zod";
import { DOCUMENT_APPROVAL_STATES, DocumentSearchPiece } from "./documents";
import { KNOWLEDGE_PUBLISHERS, KnowledgeOriginal, KnowledgePageKey } from "./knowledge";
import { DictionaryHit } from "./knowledge-dictionary";
import { DocumentKeySchema, ElementKeySchema, IsoDateTime, RefOrCommit } from "./primitives";

// The search of the knowledge base (#665, ADR-0053 §10): the company's documents, the dictionaries and the pages from outside, in this order of trust.

/** In the order of trust: what stands first is not outdone by a better hit further down. */
export const KNOWLEDGE_LAYERS = ["documents", "tables", "pages"] as const;

export type KnowledgeLayer = (typeof KNOWLEDGE_LAYERS)[number];

/** Characters of one search: a question of some sentences, or a pasted error message. */
export const KNOWLEDGE_QUERY_LENGTH_MAX = 500;
/** Searches of one request, whose hits become one list. */
export const KNOWLEDGE_QUERIES_MAX = 5;
/** Hits of one layer. */
export const KNOWLEDGE_HITS_MAX = 50;

/** What somebody looks for. Sent in the body, since addresses are logged. */
export const KnowledgeSearchRequest = z.strictObject({
  queries: z.array(z.string().max(KNOWLEDGE_QUERY_LENGTH_MAX)).min(1).max(KNOWLEDGE_QUERIES_MAX),
  /** A system with its modules, or a module with its system; absent: everything, where the right page is found much less often. */
  element: ElementKeySchema.optional(),
  /**
   * The version somebody looks at: only sources of systems and modules it has, with the lifecycle it says, `main` included. Its documents are found when it is
   * the text of `main`, otherwise that layer is empty (`searchDocuments` has them). A version of the demo company (`demo/*`) has nothing here. Absent: all sources, and what `main` says of them.
   */
  ref: RefOrCommit.optional(),
  /** Only these layers; absent: all. */
  layers: z.array(z.enum(KNOWLEDGE_LAYERS)).min(1).max(KNOWLEDGE_LAYERS.length).optional(),
  /** Hits of each layer. */
  limit: z.int().min(1).max(KNOWLEDGE_HITS_MAX).default(20),
});

export type KnowledgeSearchRequest = z.infer<typeof KnowledgeSearchRequest>;

const place = {
  /** Where it stands: the title, and the headings above the passage. */
  path: z.array(z.string()),
  /**
   * The number of the heading the passage stands below, counted in the text of the page from 1; 0 before the first. A link can point at it, whatever part of a long
   * section the passage is.
   */
  heading: z.int().min(0),
  /** The passage with the words found in it. */
  passage: z.array(DocumentSearchPiece),
  /** Found by meaning alone, and not near: a page says so, and "nothing found" stays possible. */
  weak: z.boolean(),
};

/** A document of the company on `main`. */
export const KnowledgeDocumentHit = z.object({
  document: DocumentKeySchema,
  name: z.string(),
  state: z.enum([...DOCUMENT_APPROVAL_STATES, "proposed"]),
  /**
   * As in `DocumentStatesResponse`, each only where it holds: something it describes has changed since; the state is a guess for now; the approval came with the demo
   * company, and no person gave it.
   */
  changed: z.literal(true).optional(),
  unsure: z.literal(true).optional(),
  demo: z.literal(true).optional(),
  ...place,
});

export type KnowledgeDocumentHit = z.infer<typeof KnowledgeDocumentHit>;

const inSource = {
  source: z.uuid(),
  sourceName: z.string(),
  /** The system or module of the source, and its lifecycle on `main`. */
  element: ElementKeySchema,
  lifecycle: z.string().nullable(),
  /** Whether it may go to an AI. */
  ai: z.boolean(),
};

/** A table of a dictionary. */
export const KnowledgeTableHit = z.object({
  ...inSource,
  uploadedAt: IsoDateTime,
  table: DictionaryHit,
});

export type KnowledgeTableHit = z.infer<typeof KnowledgeTableHit>;

/** A page from outside; never approved. */
export const KnowledgePageHit = z.object({
  ...inSource,
  /** Whose word it is: its mark says so. */
  publisher: z.enum(KNOWLEDGE_PUBLISHERS),
  key: KnowledgePageKey,
  title: z.string(),
  original: KnowledgeOriginal,
  /** The version of the product: the page's own, else that of the source. */
  version: z.string().nullable(),
  /** As `KnowledgePage` says them. */
  date: z.iso.date().nullable(),
  readAt: IsoDateTime,
  outdated: z.boolean(),
  ...place,
});

export type KnowledgePageHit = z.infer<typeof KnowledgePageHit>;

/** The hits of one layer, the best ones first; `more`: there are others behind them. */
const hitsOf = <Hit extends z.ZodType>(hit: Hit) =>
  z.object({ hits: z.array(hit).max(KNOWLEDGE_HITS_MAX), more: z.boolean() });

export const KnowledgeSearchResponse = z.object({
  documents: hitsOf(KnowledgeDocumentHit),
  tables: hitsOf(KnowledgeTableHit),
  pages: hitsOf(KnowledgePageHit),
  /** The systems and modules of the best 100 pages without the weak ones, those with the most of them first: the first thing to narrow a search by. */
  systems: z.array(z.object({ element: ElementKeySchema, hits: z.int().positive() })),
  /** `false`: the index is still being made, and a page may be missing. */
  complete: z.boolean(),
  /** `words`: nobody turned the question into numbers in time, or nobody can. The same search a moment later may answer by meaning. */
  by: z.enum(["words", "meaning"]),
  /** With `words`, where the install does search by meaning and there is a text for it: its container was not in time (`late`), or reads a file (`busy`), which takes longer. */
  withoutMeaning: z.enum(["late", "busy"]).optional(),
});

export type KnowledgeSearchResponse = z.infer<typeof KnowledgeSearchResponse>;

/** The index of the search, for admins. */
export const KnowledgeIndexResponse = z.object({
  /** Passages that can be found: of the pages in use and of the documents on `main`. Those of a prepared state do not count. */
  passages: z.int().min(0),
  /** Whether no page in use and no document on `main` lacks its passages at this moment. */
  complete: z.boolean(),
  /** Those of {@link passages} that can be found by meaning, too. */
  vectors: z.int().min(0),
});

export type KnowledgeIndexResponse = z.infer<typeof KnowledgeIndexResponse>;
