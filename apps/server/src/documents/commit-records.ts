import { refKind } from "@c4visual/api-contract";
import { type DocumentTargetFacts, documentFacts, type ModelDocument } from "@c4visual/model";
import type { PathCommit } from "@c4visual/workspace";
import { inArray, or, sql } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { users } from "../db/schema.ts";
import type { ModelService } from "../model/model-service.ts";
import {
  type DeclarationCache,
  type DocumentPlace,
  DocumentReader,
  declarationCache,
  documentChanges,
  isUnreadable,
} from "./document-walk.ts";
import type { RefHistory } from "./history.ts";
import {
  type ApprovalRow,
  type Compiled,
  countsAt,
  elementOf,
  type FactRow,
  factsOf,
  type TextDocument,
} from "./standing.ts";
import { isApprovingRef } from "./whose-word.ts";

// What the commits alone tell of a text that nothing is recorded for (ADR-0049 §7): after a crash, in an adopted or a restored
// repository, for the demo company.

/**
 * Commits looked at for the one that brought a text without a record: more than for the list of versions,
 * since a text nobody touched for years may lie under many changes of its neighbours.
 */
export const MAX_COMMITS = 10_000;

/** The refs whose commits get a record later: whatever only a proposal holds has none. */
export function isSharedRef(ref: string): boolean {
  const kind = refKind(ref);
  return isApprovingRef(ref) || kind === "snapshot" || kind === "demo";
}

export interface Person {
  readonly id: string;
  readonly name: string;
}

export class CommitRecords {
  private readonly db: Database;
  private readonly models: () => ModelService;
  private readonly declarations: DeclarationCache = declarationCache();

  constructor(db: Database, models: () => ModelService) {
    this.db = db;
    this.models = models;
  }

  /** Reads the declarations of older versions; what it compiled stays for all of them. */
  reader(): DocumentReader {
    return new DocumentReader(this.models(), this.declarations);
  }

  /**
   * What no record tells of the text in the version `history.head`: its approval, when `row` is
   * absent, and the facts of each `describes` line without any. Both read from the commits that brought
   * them; nothing for a text that only a proposal holds.
   */
  async missing(
    ref: string,
    history: RefHistory,
    compiled: Compiled,
    document: TextDocument,
    row: ApprovalRow | undefined,
    rows: readonly FactRow[],
    reader = this.reader(),
  ): Promise<{ approval: ApprovalRow | undefined; facts: FactRow[] }> {
    const targets = await history.settle(() =>
      documentFacts(compiled.model, compiled.stepSequences, document).filter(
        (target) =>
          row === undefined ||
          factsOf(
            history,
            [],
            rows.filter(countsAt(history, document.key, document.content, 0)),
            target,
            row,
          ) === undefined,
      ),
    );
    if (row !== undefined && targets.length === 0) return { approval: undefined, facts: [] };
    /** The commit that brought the text, and the one that attached it to each target. */
    let text: { commit: PathCommit; key: string } | undefined;
    const attached = new Map<DocumentTargetFacts, { commit: PathCommit; key: string }>();
    const open = new Map(targets.map((target) => [target, target.target as string]));
    const changes = documentChanges(this.models(), history, placeOf(document), {
      reader,
      limits: { commits: MAX_COMMITS },
    });
    for await (const change of changes) {
      const { commit, index, after, before, parent } = change;
      for (const [target, key] of open) {
        const names =
          parent === null
            ? []
            : await change.history.settle(() => change.history.earlierKeys(key, parent, index));
        const earlier = names.find(({ name }) =>
          before?.describes.some((line) => line.target === name && line.step === target.step),
        )?.name;
        if (earlier !== undefined) open.set(target, earlier);
        else {
          attached.set(target, { commit, key: after.key });
          open.delete(target);
        }
      }
      if (before?.content === after.content) continue;
      text = { commit, key: after.key };
      break;
    }
    if (row === undefined) {
      if (text === undefined || !(await this.isShared(ref, text.commit.commit))) {
        return { approval: undefined, facts: [] };
      }
    }
    const approval =
      row ??
      fromCommit(
        (text as { commit: PathCommit }).commit,
        (text as { key: string }).key,
        document.content,
        await this.peopleOf([(text as { commit: PathCommit }).commit]),
      );
    const facts: FactRow[] = [];
    for (const target of targets) {
      const since = attached.get(target) ?? text;
      const then =
        since === undefined
          ? undefined
          : await this.factAt(history, since.commit.commit, since.key, document, target);
      // The commit that attached it cannot be found or read: then as they are in this version.
      const fact = then ?? factRow(history.head, document.key, document, target);
      if (!(await this.isShared(ref, fact.commit))) continue;
      facts.push({ ...fact, added: fact.commit !== approval.commit });
    }
    return { approval: row === undefined ? approval : undefined, facts };
  }

  /** The facts of one `describes` line as of a commit of the history, without what changed with it. */
  private async factAt(
    history: RefHistory,
    commit: string,
    key: string,
    document: TextDocument,
    target: DocumentTargetFacts,
  ): Promise<FactRow | undefined> {
    let result: Compiled;
    try {
      ({ result } = await this.models().readCompiled(commit));
    } catch (error) {
      if (isUnreadable(error)) return undefined;
      throw error;
    }
    const then = elementOf(result.model, key);
    if (then?.kind !== "document") return undefined;
    const found = await history.settle(() =>
      documentFacts(result.model, result.stepSequences, then).find(
        (one) =>
          one.step === target.step && history.laterKeys(one.target, commit).has(target.target),
      ),
    );
    return found === undefined ? undefined : factRow(commit, key, document, found);
  }

  /** The people of this install the authors of `commits` are, by the email their commits carry. */
  async peopleOf(commits: readonly PathCommit[]): Promise<ReadonlyMap<string, Person>> {
    const emails = [...new Set(commits.map(({ author }) => author.email.toLowerCase()))].filter(
      (email) => email !== "",
    );
    const people = new Map<string, Person>();
    if (emails.length === 0) return people;
    // Someone without an address writes as `<user id>@users.c4visual.invalid` (`authorOf`).
    const ids = emails.flatMap(
      (email) =>
        /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})@users\.c4visual\.invalid$/.exec(
          email,
        )?.[1] ?? [],
    );
    const rows = await this.db
      .select({
        id: users.id,
        email: users.email,
        displayName: users.displayName,
        subject: users.subject,
      })
      .from(users)
      .where(
        or(
          inArray(sql`lower(${users.email})`, emails),
          ids.length === 0 ? undefined : inArray(users.id, ids),
        ),
      );
    const twice = new Set<string>();
    for (const row of rows) {
      const person = { id: row.id, name: row.displayName ?? row.subject };
      for (const email of [row.email?.toLowerCase(), `${row.id}@users.c4visual.invalid`]) {
        if (email === undefined) continue;
        // Two accounts with one address: nobody can say which of them it was.
        if (people.has(email)) twice.add(email);
        people.set(email, person);
      }
    }
    for (const email of twice) people.delete(email);
    return people;
  }

  /** Whether `main`, a scenario, a snapshot or a demo ref contains `commit` of `ref`'s history. */
  async isShared(ref: string, commit: string): Promise<boolean> {
    return isSharedRef(ref) || this.isOnAnother(ref, commit);
  }

  /** Whether `main`, a scenario, a snapshot or a demo ref other than `ref` contains `commit`. */
  async isOnAnother(ref: string, commit: string): Promise<boolean> {
    const models = this.models();
    for (const { name, commit: head } of await models.listRefs()) {
      if (name !== ref && isSharedRef(name) && (await models.isAncestor(commit, head))) return true;
    }
    return false;
  }
}

export function placeOf(document: ModelDocument): DocumentPlace {
  return {
    key: document.key,
    source: document.provenance.file,
    file: document.file,
    content: document.content,
    describes: document.describes,
  };
}

/** A git author date (`%aI`, with an offset) as UTC. */
function dateOf(text: string): Date {
  const date = new Date(text);
  return Number.isNaN(date.getTime()) ? new Date(0) : date;
}

export const isoDate = (text: string) => dateOf(text).toISOString();

/** The record a commit alone allows: git does not say which role its author had. */
export function fromCommit(
  commit: PathCommit,
  document: string,
  content: string,
  people: ReadonlyMap<string, Person>,
): ApprovalRow {
  const person = people.get(commit.author.email.toLowerCase());
  return {
    id: 0,
    document,
    content,
    commit: commit.commit,
    state: "taken-over",
    personId: person?.id ?? null,
    personName: person?.name ?? null,
    transport: null,
    at: dateOf(commit.date),
    fromCommit: true,
    writerId: null,
    writerName: null,
  };
}

/** The facts of one `describes` line as a commit alone tells them: not what changed with it. */
function factRow(
  commit: string,
  key: string,
  { content }: TextDocument,
  target: DocumentTargetFacts,
): FactRow {
  return {
    id: 0,
    document: key,
    content,
    commit,
    target: target.target,
    step: target.step ?? "",
    added: false,
    line: null,
    parts: target.parts.map((part) => ({ ...part, changed: null })),
    fromCommit: true,
  };
}
