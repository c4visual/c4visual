import {
  type DocumentTargetFacts,
  documentFacts,
  type ElementKey,
  type ModelDocument,
  sameFacts,
} from "@c4visual/model";
import type { documentApprovals, documentFactRows, StoredFactPart } from "../db/schema.ts";
import type { RefHistory } from "./history.ts";
import {
  type ApprovalRow,
  bestApproval,
  type Compiled,
  countsAt,
  elementOf,
  type FactRow,
  factsOf,
  formerLines,
  isGivenUp,
  isThere,
  NO_RECORDS,
  type TextDocument,
  type TextRecords,
  textDocuments,
} from "./standing.ts";

// What an update of `main` or a scenario records about its texts (ADR-0049 §7). Pure: the versions, the history and the stored
// records come from the caller (`approvals.ts`), which stores the answer. The rows are permanent: the rules have
// tests of their own (`test/document-update-records.test.ts`), the mapped `local` one over REST (`document-approvals.test.ts`).

export type NewApproval = typeof documentApprovals.$inferInsert;
export type NewFact = typeof documentFactRows.$inferInsert;

/** One update of a branch, with everything that tells what it let in. */
export interface TextUpdate {
  /** The commits of the new version, and the names of its elements. */
  readonly history: RefHistory;
  readonly head: string;
  /** The version before; `null` for the first one of all. */
  readonly old: string | null;
  readonly before: Compiled;
  readonly after: Compiled;
  /** What is stored about the texts of the new version, by content id. */
  readonly stored: ReadonlyMap<string, TextRecords>;
  /** Whether another branch had the new commit before. */
  readonly elsewhere: boolean;
  /** Who moved the branch, and for which documents their word is the owner's own. */
  readonly by: {
    readonly id: string | null;
    readonly name: string | null;
    readonly transport: NewApproval["transport"];
    readonly approves: (document: ModelDocument) => boolean;
  };
  readonly at: Date;
}

/**
 * The approvals and facts of an update: for a new or changed text one approval with the facts of its lines; for the same text only
 * those of new lines and of lines it gave up; nothing for what a rename, a move or a merge brought along. May ask `history` for names
 * ({@link RefHistory.settle}), so it must do nothing else.
 */
export function recordsOfUpdate({
  history,
  head,
  old,
  before,
  after,
  stored,
  elsewhere,
  by,
  at,
}: TextUpdate): { readonly approvals: NewApproval[]; readonly facts: NewFact[] } {
  const documents = textDocuments(after.model);
  const storedApprovals = [...stored.values()].flatMap((records) => records.approvals);
  const storedFacts = [...stored.values()].flatMap((records) => records.facts);
  /** What a key of the version before may be called now, and what one of now was called then. */
  const then = (key: string) =>
    (old === null ? [] : history.earlierKeys(key, old)).flatMap(({ name, instead }) => {
      const element = elementOf(before.model, name);
      // It has another name now: this one was given to something new.
      const gone = instead.some((other) => elementOf(after.model, other) !== undefined);
      return element === undefined || gone ? [] : [element];
    });
  const names: Names = {
    later: (key) => (old === null ? new Set([key]) : history.laterKeys(key, old)),
    now: (key) => {
      const later = [...names.later(key)];
      return later.find((name) => elementOf(after.model, name) !== undefined) ?? key;
    },
    before: (key) => {
      const [first, ...others] = then(key);
      const itself = [first, ...others].find((element) => element?.key === key);
      // A `local` element mapped onto one of the catalog that was there already: no rename of that one.
      const mapped =
        itself !== undefined &&
        first?.provenance.local === true &&
        elementOf(after.model, key)?.provenance.local !== true;
      return (mapped ? itself : first)?.key;
    },
  };
  // Brought along: recorded on the other side of a merge, or on the branch this one follows.
  const brought = (row: ApprovalRow | FactRow, document: TextDocument) =>
    row.content === document.content &&
    (row.commit !== head || !row.fromCommit || elsewhere) &&
    history.contains(row.commit) &&
    (old === null || !history.reaches(old, row.commit)) &&
    history.laterKeys(row.document, row.commit).has(document.key);

  const approvals: NewApproval[] = [];
  const facts: NewFact[] = [];
  for (const document of documents) {
    const known = then(document.key)
      .filter((element) => element.kind === "document")
      .sort(
        (a, b) => Number(b.content === document.content) - Number(a.content === document.content),
      )[0];
    const same = known?.content === document.content;
    const merged = !same && storedApprovals.some((row) => brought(row, document));
    const added = same || merged;
    const counting = added
      ? bestApproval(history, storedApprovals, document.key, document.content, 0)
      : undefined;
    const along = storedFacts.filter((row) => brought(row, document));
    const records = stored.get(document.content) ?? NO_RECORDS;
    if (added) {
      // Lines it gave up while their step is still there, here or on a side of a merge.
      for (const { target, step } of formerLines(history, after, document, records)) {
        const line = step === "" ? undefined : step;
        const formerly = names.before(target);
        // Given up in this update or, before that was recorded (0.6.0), in an earlier one.
        const earlier =
          known !== undefined &&
          formerly !== undefined &&
          !known.describes.some((one) => one.target === formerly && one.step === line) &&
          isThere(before, known, formerly, line);
        if (!earlier && !isThere(after, document, target, line)) continue;
        facts.push({
          document: document.key,
          content: document.content,
          commit: head,
          target,
          step,
          added: false,
          line: "given-up",
          parts: [],
          fromCommit: false,
        });
      }
    }
    if (!added) {
      approvals.push({
        document: document.key,
        content: document.content,
        commit: head,
        state: by.approves(document) ? "approved" : "taken-over",
        personId: by.id,
        personName: by.name,
        transport: by.transport,
        at,
        fromCommit: false,
      });
    }
    for (const target of documentFacts(after.model, after.stepSequences, document)) {
      const named = (line: { readonly target: string; readonly step?: string }) =>
        names.later(line.target).has(target.target) && line.step === target.step;
      if (added) {
        if (same && known.describes.some(named)) {
          // Another side of the merge gave the line up and this one kept it.
          if (isKeptAgainst(history, old, records.facts, document, target)) {
            facts.push({
              document: document.key,
              content: document.content,
              commit: head,
              target: target.target,
              step: target.step ?? "",
              added: false,
              line: "kept",
              parts: [],
              fromCommit: false,
            });
          }
          continue;
        }
        // Only facts that are shown with the approval that counts make these needless.
        if (counting && factsOf(history, [], along, target, counting)) continue;
      }
      facts.push({
        document: document.key,
        content: document.content,
        commit: head,
        target: target.target,
        step: target.step ?? "",
        // A line the text did not have before belongs to this commit, whichever approval counts.
        added: added || (known !== undefined && !known.describes.some(named)),
        parts: withChanges(target, before, names),
        fromCommit: false,
      });
    }
  }
  return { approvals, facts };
}

/**
 * Whether what a merge brought into the version says that a line was given up which the document names still; the version `old`
 * did not say so.
 */
function isKeptAgainst(
  history: RefHistory,
  old: string | null,
  rows: readonly FactRow[],
  document: TextDocument,
  target: DocumentTargetFacts,
): boolean {
  if (old === null || !rows.some(({ line }) => line === "given-up")) return false;
  const mine = rows.filter(countsAt(history, document.key, document.content, 0));
  return mine.some(
    (row) =>
      row.line === null &&
      row.step === (target.step ?? "") &&
      history.laterKeys(row.target, row.commit).has(target.target) &&
      history.reaches(old, row.commit) &&
      isGivenUp(history, mine, row) &&
      !isGivenUp(
        history,
        mine.filter(({ commit }) => history.reaches(old, commit)),
        row,
      ),
  );
}

/** The names of the elements of two versions, through the renames the app recorded between them. */
interface Names {
  later(key: string): ReadonlySet<string>;
  /** The later name the newer version has, else the name itself. */
  now(key: string): string;
  /** The name in the older version, `undefined` for an element it did not have. */
  before(key: string): string | undefined;
}

/** The facts of a target, each step with whether the version before had it already with others. */
function withChanges(
  target: DocumentTargetFacts,
  before: Compiled,
  names: Names,
): StoredFactPart[] {
  const key = names.before(target.target);
  const element = key === undefined ? undefined : elementOf(before.model, key);
  const [then] =
    element === undefined
      ? []
      : documentFacts(before.model, before.stepSequences, {
          ...(element.kind === "process" ? { department: element.department } : {}),
          describes: [
            { target: key as never, ...(target.step === undefined ? {} : { step: target.step }) },
          ],
        });
  return target.parts.map((part) => {
    const old = then?.parts.find(({ step }) => step === part.step);
    return {
      ...part,
      changed: old !== undefined && !sameFacts(old, part, (name) => names.now(name) as ElementKey),
    };
  });
}
