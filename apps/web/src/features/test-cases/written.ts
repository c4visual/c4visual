/**
 * What the page holds of the drafts and keeps in this browser (#578): the answer, which has cost tokens, what was picked, and the
 * texts being corrected. Read back as untrusted, as every draft of `lib/drafts.ts`.
 */
import { ProposedTestCase, TestCaseDraftResult } from "@c4visual/api-contract";
import {
  type NewDocumentPlace,
  newDocumentPlace,
  type OrgKey,
  type ProcessKey,
  type TakenByDocuments,
} from "@c4visual/model";
import type { TFunction } from "i18next";
import type { Node } from "prosemirror-model";
import { z } from "zod";
import { addOperation, type DocumentValue } from "../document-editor/document-change";
import { docOf, schema, treeOf } from "../document-editor/schema";
import { writeMarkdown } from "../documents/write-markdown";
import { caseTree, caseValue } from "./cases";

/** One chosen case as it is being corrected. */
export interface WrittenCase {
  /** Its place in the answer. */
  readonly index: number;
  readonly value: DocumentValue;
  readonly doc: Node;
}

export interface TestCaseWork {
  /** The draft on the server it came from; gone after 24 hours, while this stays. */
  readonly draft: string;
  readonly basis: Pick<TestCaseDraftResult, "commit" | "steps" | "coverage" | "documents">;
  readonly cases: readonly ProposedTestCase[];
  readonly picked: readonly number[];
  /** In the order of the answer; one that is not picked any more keeps its corrections. */
  readonly written: readonly WrittenCase[];
  /** The person is correcting, no longer picking. */
  readonly writing: boolean;
}

const Stored = z.object({
  draft: z.string(),
  basis: TestCaseDraftResult.pick({ commit: true, steps: true, coverage: true, documents: true }),
  cases: z.array(ProposedTestCase),
  picked: z.array(z.number().int().nonnegative()),
  written: z.array(
    z.object({
      index: z.number().int().nonnegative(),
      value: z.object({
        name: z.string(),
        place: z.string(),
        kind: z.enum(["work_instruction", "test_case"]),
        targets: z.array(z.object({ target: z.string(), step: z.string() })),
      }),
      doc: z.unknown(),
    }),
  ),
  writing: z.boolean(),
});

export const storedWork = (work: TestCaseWork): object => ({
  ...work,
  written: work.written.map(({ doc, ...rest }) => ({ ...rest, doc: doc.toJSON() })),
});

/** The work of a stored draft; `undefined` for anything else, also from another version of the app. */
export function workIn(stored: unknown): TestCaseWork | undefined {
  const read = Stored.safeParse(stored);
  if (!read.success) return undefined;
  const { cases, picked, written, ...rest } = read.data;
  const known = (index: number) => index < cases.length;
  const texts = written.flatMap(({ index, value, doc }): WrittenCase[] => {
    try {
      const node = schema.nodeFromJSON(doc);
      node.check();
      return known(index) ? [{ index, value: value as DocumentValue, doc: node }] : [];
    } catch {
      return [];
    }
  });
  const chosen = picked.filter(known);
  const isWhole = chosen.every((index) => texts.some((text) => text.index === index));
  return {
    ...rest,
    cases,
    picked: chosen,
    written: texts,
    // Back to the list, from where a text that cannot be read starts again.
    writing: rest.writing && chosen.length > 0 && isWhole,
  };
}

/** The picked cases with a text each: the one being corrected, else the template filled in. */
export function startWriting(
  work: TestCaseWork,
  process: ProcessKey,
  department: OrgKey,
  t: TFunction,
): TestCaseWork {
  const known = new Map(work.written.map((entry) => [entry.index, entry]));
  for (const index of work.picked) {
    const proposed = work.cases[index];
    if (proposed === undefined || known.has(index)) continue;
    known.set(index, {
      index,
      value: caseValue(proposed, process, department),
      doc: docOf(caseTree(proposed, t)),
    });
  }
  return {
    ...work,
    written: [...known.values()].sort((a, b) => a.index - b.index),
    writing: true,
  };
}

/** The cases that are saved, in the order of the answer. */
export const chosenCases = ({ written, picked }: TestCaseWork): WrittenCase[] =>
  written.filter(({ index }) => picked.includes(index));

export const textOf = ({ doc }: WrittenCase): string => writeMarkdown(treeOf(doc));

export interface NewTestCase {
  readonly place: NewDocumentPlace;
  readonly operation: NonNullable<ReturnType<typeof addOperation>>;
  readonly text: string;
}

/** Each case as a new document. Every one takes its id and file away from the next, so two of one name get two. */
export function newTestCases(
  cases: readonly WrittenCase[],
  taken: TakenByDocuments,
  locale: "de" | "en" | undefined,
): NewTestCase[] {
  const next = { ...taken, keys: new Set(taken.keys), files: new Set(taken.files) };
  return cases.flatMap((entry) => {
    const { name, place: department, kind } = entry.value;
    if (department === "" || department === "catalog") return [];
    const place = newDocumentPlace({ name, department, kind }, next, locale);
    const operation = addOperation(entry.value, place);
    if (operation === undefined) return [];
    next.keys.add(place.key);
    next.files.add(place.file.toLowerCase());
    return [{ place, operation, text: textOf(entry) }];
  });
}
