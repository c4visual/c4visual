import {
  type DocumentKey,
  isElementKey,
  type ProcessBranch,
  type ProcessKey,
} from "@c4visual/model";
import { z } from "zod";
import { DocumentDraftFailure } from "./document-drafts";
import { DocumentKeySchema } from "./documents";
import { UiLocale } from "./preferences";
import { CommitId, IsoDateTime, WritableRef } from "./primitives";
import { DocumentDraftBlock } from "./value-stream-reports";

// „Testfälle entwerfen“ (#578, ADR-0013): what the rule says is open, what a call would send, and the test cases the AI
// proposes. They are data, never Markdown: the app writes the text with its own template.

/** A `process:` key. */
const ProcessKeySchema = z.custom<ProcessKey>(
  (value) => isElementKey(value, "process"),
  "Expected a process key such as process:p2p",
);

/** What of an answer is kept at most; the rest is dropped. */
export const TEST_CASE_DRAFT_LIMITS = {
  cases: 12,
  rows: 30,
  /** Characters of a name, of a starting state or test data, and of one cell. */
  name: 160,
  text: 2_000,
  cell: 600,
} as const;

/** Path of the routes: a process of `main`, a scenario or an open proposal. */
export const TestCaseDraftParams = z.strictObject({ ref: WritableRef, process: ProcessKeySchema });
export type TestCaseDraftParams = z.infer<typeof TestCaseDraftParams>;

/** What a document is for the drafts (`TestCaseSource` of `@c4visual/context-pack`). */
export const TEST_CASE_SOURCES = ["instruction", "guide", "testCase"] as const;
/** Why a text is not sent (`TestCaseTextMissing` of `@c4visual/context-pack`). */
export const TEST_CASE_TEXT_MISSING = ["size", "elsewhere", "unreadable"] as const;

export const TestCaseDraftDocument = z.object({
  key: DocumentKeySchema,
  name: z.string(),
  source: z.enum(TEST_CASE_SOURCES),
  /** The names of the processes it is an instruction of, when steps call those. Left out for the process's own. */
  calledProcesses: z.array(z.string()).min(1).optional(),
  /** Its text is not sent, only its name and what it describes. Left out for one that is sent. */
  missing: z.enum(TEST_CASE_TEXT_MISSING).optional(),
});
export type TestCaseDraftDocument = z.infer<typeof TestCaseDraftDocument>;

/** One way a process can take (`ProcessBranch` of `@c4visual/model`). */
const Branch = z.custom<ProcessBranch>(
  (value) => typeof value === "object" && value !== null && "id" in value && "kind" in value,
  "Expected a branch",
);

const StepName = z.object({ id: z.string(), name: z.string() });

/** What the test cases there are leave open: by the rule, without the AI (`testCaseCoverage` of `@c4visual/model`). */
export const TestCaseCoverageAnswer = z.object({
  steps: z.number().int().nonnegative(),
  untested: z.array(StepName.extend({ branch: z.string().optional() })),
  wholeProcess: z.array(DocumentKeySchema),
  branches: z.array(Branch),
  uncheckedBranches: z.array(z.string()),
  /** `false`: the drawing cannot be read, so nobody knows its branches. */
  branchesKnown: z.boolean(),
});
export type TestCaseCoverageAnswer = z.infer<typeof TestCaseCoverageAnswer>;

/** `normal`: the usual way; `branch`: another way of the drawing; `exception`: something goes wrong. In this order. */
export const TEST_CASE_KINDS = ["normal", "branch", "exception"] as const;
export type TestCaseKind = (typeof TEST_CASE_KINDS)[number];

export const TestCaseRow = z.object({
  /** What the tester does. */
  action: z.string(),
  /** What must happen; with `open` the question that has to be answered first, or empty. */
  expected: z.string(),
  /** Nothing that was sent says what must happen. */
  open: z.boolean(),
  /** The document the expected result comes from. Left out when it is open. */
  source: DocumentKeySchema.optional(),
});
export type TestCaseRow = z.infer<typeof TestCaseRow>;

export const ProposedTestCase = z.object({
  name: z.string(),
  kind: z.enum(TEST_CASE_KINDS),
  /** The steps it goes through, in the order it takes them. At least one, all of the process. */
  steps: z.array(z.string()),
  /** The branches it takes. */
  branches: z.array(z.string()),
  /** The starting state and the test data, as plain text; empty when nothing says so. */
  initial: z.string(),
  data: z.string(),
  rows: z.array(TestCaseRow),
});
export type ProposedTestCase = z.infer<typeof ProposedTestCase>;

/** The version test cases are drafted for, as it was then: the page needs no second source for a name. */
const TestCaseDraftVersion = z.object({
  commit: CommitId,
  steps: z.array(StepName),
  coverage: TestCaseCoverageAnswer,
  /** In the order they are sent. */
  documents: z.array(TestCaseDraftDocument),
});

/** What the AI proposed, with the version it read; an empty list when it found nothing useful to add. */
export const TestCaseDraftResult = TestCaseDraftVersion.extend({
  cases: z.array(ProposedTestCase),
});
export type TestCaseDraftResult = z.infer<typeof TestCaseDraftResult>;

/** What a draft of test cases is about, as its row holds it. */
export const TestCaseDraftSubject = z.strictObject({ process: ProcessKeySchema });
export type TestCaseDraftSubject = z.infer<typeof TestCaseDraftSubject>;

/** One call, of the person who made it: it runs on when they leave the page, and is deleted after 24 hours at the latest. */
export const TestCaseDraft = z.object({
  id: z.uuid(),
  ref: WritableRef,
  process: ProcessKeySchema,
  state: z.enum(["running", "ready", "failed"]),
  createdAt: IsoDateTime,
  expiresAt: IsoDateTime,
  /** With `failed`. */
  failure: DocumentDraftFailure.nullable(),
  /** With `ready`. */
  result: TestCaseDraftResult.nullable(),
});
export type TestCaseDraft = z.infer<typeof TestCaseDraft>;

/** What is open and what a call would send, as of now. */
export const TestCaseDraftBasis = TestCaseDraftVersion.extend({
  /** The token limit that already refuses the smallest draft. */
  blocked: DocumentDraftBlock.nullable(),
  /** The caller's draft of this process in this version, if there is one. */
  draft: TestCaseDraft.nullable(),
  /** The caller's drafts of other processes and versions, the newest first: only a few may wait at a time. */
  others: z.array(TestCaseDraft.pick({ id: true, ref: true, process: true })),
});
export type TestCaseDraftBasis = z.infer<typeof TestCaseDraftBasis>;

/** The language the test cases are written in. */
export const TestCaseDraftQuery = z.strictObject({ locale: UiLocale });

/**
 * From here on the process and the named texts go to the provider. `commit`: the version whose documents the notice named;
 * `confirmed`: the person has read what is sent and that nothing in it may not be shared.
 */
export const StartTestCaseDraftRequest = z.strictObject({
  commit: CommitId,
  /**
   * The documents whose text the notice named (`sentDocuments`): exactly those are sent, or nothing. A page that was
   * open during an upgrade leaves it out: then no text goes that such a page cannot have named, those of called processes.
   */
  named: z.array(DocumentKeySchema).max(10_000).optional(),
  locale: UiLocale,
  confirmed: z.literal(true),
});

export const TestCaseDraftIdParams = z.strictObject({ id: z.uuid() });

/** The documents whose text goes to the provider, and those left out. */
export function sentDocuments<T extends { readonly key: DocumentKey; readonly missing?: unknown }>(
  documents: readonly T[],
): { readonly sent: T[]; readonly leftOut: T[] } {
  return {
    sent: documents.filter(({ missing }) => missing === undefined),
    leftOut: documents.filter(({ missing }) => missing !== undefined),
  };
}
