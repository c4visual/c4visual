import {
  type CompanyModel,
  type DocumentTargetChange,
  type DocumentTargetFacts,
  documentChanges,
  documentFacts,
  type ElementKey,
  elementsOfKind,
  type ModelDocument,
  type StepSequences,
} from "@c4visual/model";
import type {
  documentApprovals,
  documentConfirmations,
  documentFactRows,
  StoredFactPart,
} from "../db/schema.ts";
import type { RefHistory } from "./history.ts";

// How a text stands in a version (ADR-0049 §7, #571): which approval or confirmation counts, what it was given for,
// and what of that is different now. Pure: everything comes from the stored records, the open version and the
// renames the app recorded, so no older version is read for it. Whoever shows a state asks {@link standingOf}.

export type ApprovalRow = typeof documentApprovals.$inferSelect;
export type FactRow = typeof documentFactRows.$inferSelect;
export type ConfirmationRow = typeof documentConfirmations.$inferSelect;

/** A document whose text can be read. */
export type TextDocument = ModelDocument & { readonly content: string };

export function hasText(document: ModelDocument): document is TextDocument {
  return document.content !== undefined;
}

export function textDocuments(model: CompanyModel): TextDocument[] {
  return elementsOfKind(model, "document").filter(hasText);
}

export function elementOf(model: CompanyModel, key: string) {
  return Object.hasOwn(model.elements, key) ? model.elements[key as ElementKey] : undefined;
}

/** The first of `keys` that is a document of `model`. */
export function documentIn(model: CompanyModel, keys: Iterable<string>): ModelDocument | undefined {
  for (const name of keys) {
    const element = elementOf(model, name);
    if (element?.kind === "document") return element;
  }
  return undefined;
}

/** A version as it was compiled. */
export interface Compiled {
  readonly model: CompanyModel;
  readonly stepSequences: StepSequences;
}

/** What a version contains, and what the names of its commits have become in it (`RefHistory`). */
export interface VersionNames {
  contains(commit: string): boolean;
  /** Whether `commit` is, or contains, `other`. */
  reaches(commit: string, other: string): boolean;
  /** What `key`, as it was at `commit`, may be called in the version. */
  laterKeys(key: string, commit: string): ReadonlySet<string>;
}

/** What is stored about a text, whichever document and version it belongs to. */
export interface TextRecords {
  readonly approvals: readonly ApprovalRow[];
  readonly confirmations: readonly ConfirmationRow[];
  readonly facts: readonly FactRow[];
}

export const NO_RECORDS: TextRecords = { approvals: [], confirmations: [], facts: [] };

/** What one line rested on, and how it is called in the version. */
export interface StandingLine {
  readonly row: FactRow;
  readonly target: ElementKey;
}

/** A change with the facts it is told from. */
export interface StandingChange extends DocumentTargetChange {
  readonly row: FactRow;
}

export interface Standing {
  /** Who approved the text or took it over: the page's „… von …“. */
  readonly approval: ApprovalRow;
  /** Who said last that it still holds. */
  readonly confirmation: ApprovalRow | undefined;
  /** The one of the two whose facts the text is compared with. */
  readonly counting: ApprovalRow;
  /** What the lines the document has now rested on. */
  readonly lines: readonly StandingLine[];
  readonly changes: readonly StandingChange[];
  /** Whether the text ever belonged to anything it can be compared with. */
  readonly comparable: boolean;
  /** Whether anybody said „Gilt weiterhin“ in this version, also when that word is the one shown as the approval. */
  readonly confirmed: boolean;
}

/** Somebody's word for a text: an approval, or a confirmation with the facts it was given for. */
interface Word {
  readonly row: ApprovalRow;
  readonly confirmed: readonly FactRow[] | undefined;
}

/**
 * „Freigegeben“ before „Übernommen“, then the latest (ADR-0049 §7).
 */
export function byWeight(a: ApprovalRow, b: ApprovalRow): number {
  return (
    Number(b.state === "approved") - Number(a.state === "approved") ||
    b.at.getTime() - a.at.getTime() ||
    b.id - a.id
  );
}

/**
 * How the text of `document` stands in the version `compiled`: of everybody's word that counts there, one that was given
 * for the facts of now goes first; without one the weightiest counts, and `changes` says what is different.
 * `undefined` when nothing is recorded that counts.
 */
export function standingOf(
  names: VersionNames,
  compiled: Compiled,
  document: TextDocument,
  records: TextRecords,
): Standing | undefined {
  const { content } = document;
  const version = asPresent(names, compiled.model);
  const mine = (row: { document: string; content: string; commit: string }) =>
    row.content === content &&
    version.contains(row.commit) &&
    version.laterKeys(row.document, row.commit).has(document.key);
  const confirmations = records.confirmations.filter(mine);
  const words = [
    ...records.approvals.filter(mine).map((row): Word => ({ row, confirmed: undefined })),
    ...confirmations.map(wordOf),
  ].sort((a, b) => byWeight(a.row, b.row));
  const facts = records.facts.filter(mine);
  const present = documentFacts(compiled.model, compiled.stepSequences, document);
  let first: Standing | undefined;
  for (const word of words) {
    const changesIn = (row: FactRow) => changesOf(version, compiled, document, row);
    const lines = linesOf(version, present, facts, word, changesIn);
    const changes = lines.all.flatMap(changesIn);
    const standing = {
      ...named(words, word),
      counting: word.row,
      lines: lines.present,
      changes,
      comparable: present.length + lines.all.length > 0,
      confirmed: confirmations.length > 0,
    };
    if (changes.length === 0) return standing;
    first ??= standing;
  }
  return first;
}

/**
 * The names of a version with only one for each element where several are possible: the likeliest that the version has. So an
 * element renamed beside a merge is not taken for a new one that got its old name.
 */
export function asPresent(names: VersionNames, model: CompanyModel): VersionNames {
  return {
    contains: (commit) => names.contains(commit),
    reaches: (commit, other) => names.reaches(commit, other),
    laterKeys: (key, commit) => {
      const later = names.laterKeys(key, commit);
      if (later.size < 2) return later;
      const there = [...later].find((name) => Object.hasOwn(model.elements, name));
      return there === undefined ? later : new Set([there]);
    },
  };
}

/**
 * The lines somebody's word for a text was given for, or that it got later, and that the document has no longer although nothing
 * says that it gave them up: under the name they have in the version, once each.
 */
export function formerLines(
  names: VersionNames,
  compiled: Compiled,
  document: TextDocument,
  records: TextRecords,
): { readonly target: string; readonly step: string }[] {
  const version = asPresent(names, compiled.model);
  const mine = (row: { document: string; content: string; commit: string }) =>
    row.content === document.content &&
    version.contains(row.commit) &&
    version.laterKeys(row.document, row.commit).has(document.key);
  const facts = records.facts.filter(mine);
  const present = documentFacts(compiled.model, compiled.stepSequences, document);
  const rows = [
    ...facts,
    ...records.confirmations.filter(mine).flatMap((row) => wordOf(row).confirmed ?? []),
  ].filter(
    (row) =>
      row.line === null &&
      !present.some((target) => isLine(version, row, target)) &&
      !isGivenUp(version, facts, row),
  );
  const lines = new Map<string, { target: string; step: string }>();
  for (const { target, step, commit } of rows) {
    const now = [...version.laterKeys(target, commit)][0] ?? target;
    lines.set(JSON.stringify([now, step]), { target: now, step });
  }
  return [...lines.values()];
}

/** Of a text's words in the order of their weight, the one that counts when nobody asks what it was given for. */
export function weightiest(
  approvals: readonly ApprovalRow[],
  confirmations: readonly ConfirmationRow[],
): Pick<Standing, "approval" | "confirmation"> | undefined {
  const words = [
    ...approvals.map((row): Word => ({ row, confirmed: undefined })),
    ...confirmations.map(wordOf),
  ].sort((a, b) => byWeight(a.row, b.row));
  const [first] = words;
  return first === undefined ? undefined : named(words, first);
}

/**
 * Who is named for the word that counts. A confirmation says that a text still holds, so the one who approved it before is
 * named first; without one the first who confirmed it approved it.
 */
function named(
  words: readonly Word[],
  { row, confirmed }: Word,
): Pick<Standing, "approval" | "confirmation"> {
  if (confirmed === undefined) return { approval: row, confirmation: undefined };
  const alike = words.filter((word) => word.row.state === row.state && word.row.at <= row.at);
  const approval = alike.find((word) => word.confirmed === undefined) ?? (alike.at(-1) as Word);
  const confirmation = approval.row === row ? undefined : row;
  if (approval.confirmed === undefined) return { approval: approval.row, confirmation };
  // Somebody approved a text that was only taken over: who wrote it is known from then (ADR-0051).
  const before = words.find((word) => word.confirmed === undefined)?.row;
  const { writerId = null, writerName = null } = before ?? {};
  return { approval: { ...approval.row, writerId, writerName }, confirmation };
}

function wordOf(row: ConfirmationRow): Word {
  const { facts, ...said } = row;
  return {
    row: { ...said, transport: "rest", fromCommit: false, writerId: null, writerName: null },
    confirmed: facts.map(
      (line): FactRow => ({
        id: 0,
        document: row.document,
        content: row.content,
        commit: row.commit,
        target: line.target,
        step: line.step ?? "",
        added: false,
        line: null,
        parts: line.parts.map((part): StoredFactPart => ({ ...part, changed: null })),
        fromCommit: false,
      }),
    ),
  };
}

/** The lines a word was given for, and those the text got after it. */
function linesOf(
  version: VersionNames,
  present: readonly DocumentTargetFacts[],
  facts: readonly FactRow[],
  { row: word, confirmed }: Word,
  changesIn: (row: FactRow) => readonly unknown[],
): { present: StandingLine[]; all: FactRow[] } {
  const found = present.flatMap((target): StandingLine[] => {
    const row = factsOf(version, confirmed ?? [], facts, target, word, changesIn);
    return row === undefined ? [] : [{ row, target: target.target }];
  });
  const isPresent = (row: FactRow) => present.some((target) => isLine(version, row, target));
  /** Lines the document has no longer: of the word itself, or attached after it. */
  const former = [
    ...(confirmed ?? facts.filter((row) => !row.added && row.commit === word.commit)),
    ...facts.filter(
      (row) =>
        row.added && (row.commit === word.commit || !version.reaches(word.commit, row.commit)),
    ),
  ].filter((row) => row.line === null && !isPresent(row) && !isGivenUp(version, facts, row));
  // Of one line the latest facts.
  const latest: FactRow[] = [];
  for (const row of former) {
    const at = latest.findIndex((other) => isSameLine(version, row, other));
    if (at === -1) latest.push(row);
    else if (version.reaches(row.commit, (latest[at] as FactRow).commit)) latest[at] = row;
  }
  return { present: found, all: [...found.map(({ row }) => row), ...latest] };
}

/** Whether the document gave the line up after `row` was stored, while its step was still there, and no merge kept it since. */
export function isGivenUp(version: VersionNames, facts: readonly FactRow[], row: FactRow): boolean {
  const after = (later: FactRow, earlier: FactRow) =>
    later.commit !== earlier.commit &&
    version.reaches(later.commit, earlier.commit) &&
    isSameLine(version, earlier, later);
  return facts.some(
    (given) =>
      given.line === "given-up" &&
      after(given, row) &&
      !facts.some((kept) => kept.line === "kept" && after(kept, given)),
  );
}

function isSameLine(version: VersionNames, a: FactRow, b: FactRow): boolean {
  if (a.step !== b.step) return false;
  const names = version.laterKeys(b.target, b.commit);
  return [...version.laterKeys(a.target, a.commit)].some((name) => names.has(name));
}

function isLine(
  version: VersionNames,
  row: FactRow,
  { target, step }: Pick<DocumentTargetFacts, "target" | "step">,
): boolean {
  return row.step === (step ?? "") && version.laterKeys(row.target, row.commit).has(target);
}

/**
 * The facts that belong to a word for one `describes` line: the latest that attached the text to it after the word, else
 * those of the word itself, else the latest of the same text. Of two that stand beside each other, attached on two branches, one
 * without `changes` goes first. `facts` are those of this document's text.
 */
export function factsOf(
  version: VersionNames,
  own: readonly FactRow[],
  facts: readonly FactRow[],
  target: Pick<DocumentTargetFacts, "target" | "step">,
  word: Pick<ApprovalRow, "commit">,
  changes: (row: FactRow) => readonly unknown[] = () => [],
): FactRow | undefined {
  const rank = (row: FactRow) => {
    if (own.includes(row)) return 1.5;
    if (row.commit === word.commit) return 1;
    return row.added && version.reaches(row.commit, word.commit) ? 2 : 0;
  };
  const later = (a: FactRow, b: FactRow) =>
    rank(a) - rank(b) ||
    Number(version.reaches(a.commit, b.commit)) - Number(version.reaches(b.commit, a.commit)) ||
    Number(changes(a).length === 0) - Number(changes(b).length === 0) ||
    a.id - b.id;
  return [...facts, ...own]
    .filter(
      (row) => row.line === null && isLine(version, row, target) && !isGivenUp(version, facts, row),
    )
    .reduce<FactRow | undefined>(
      (best, row) => (best === undefined || later(row, best) > 0 ? row : best),
      undefined,
    );
}

function changesOf(
  version: VersionNames,
  { model, stepSequences }: Compiled,
  document: TextDocument,
  row: FactRow,
): StandingChange[] {
  return documentChanges(
    model,
    stepSequences,
    document,
    [basisOf(row)],
    (key) => version.laterKeys(key, row.commit) as ReadonlySet<ElementKey>,
  ).map((change) => ({ ...change, row }));
}

/** The facts of a row as the model compares them. */
export function basisOf(row: FactRow): DocumentTargetFacts {
  return {
    target: row.target as ElementKey,
    ...(row.step === "" ? {} : { step: row.step }),
    parts: row.parts,
  };
}

/** Whether a record is one of the text `content` of `document` as that was called in the version at `index`. */
export function countsAt(history: RefHistory, document: string, content: string, index: number) {
  return (row: { document: string; content: string; commit: string }) =>
    row.content === content &&
    history.contains(row.commit, index) &&
    history.laterKeys(row.document, row.commit, index).has(document);
}

/** The weightiest approval of a text in the version at `index`, whatever it was given for. */
export function bestApproval(
  history: RefHistory,
  rows: readonly ApprovalRow[],
  document: string,
  content: string,
  index: number,
): ApprovalRow | undefined {
  return rows.filter(countsAt(history, document, content, index)).sort(byWeight)[0];
}

/** Whether a version still has the process with the step, or the system, a line named. */
export function isThere(
  { model, stepSequences }: Compiled,
  { department }: ModelDocument,
  target: string,
  step: string | undefined,
): boolean {
  const line = { target: target as never, ...(step === undefined ? {} : { step }) };
  const [facts] = documentFacts(model, stepSequences, {
    ...(department === undefined ? {} : { department }),
    describes: [line],
  });
  return facts !== undefined && facts.parts.length > 0;
}
