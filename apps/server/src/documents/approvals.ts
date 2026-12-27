import type {
  DocumentApproval,
  DocumentBasis,
  DocumentStatesResponse,
  DocumentVersion,
} from "@c4visual/api-contract";
import { DOCUMENT_VERSIONS_MAX, refKind } from "@c4visual/api-contract";
import {
  type CompanyModel,
  type DocumentKey,
  type DocumentTargetFacts,
  documentFacts,
  type ElementKey,
  elementsOfKind,
  type ModelDocument,
  sameFacts,
} from "@c4visual/model";
import type { PathCommit } from "@c4visual/workspace";
import { and, eq, inArray, or, sql } from "drizzle-orm";
import { loadAuthContext } from "../auth/grants.ts";
import { hasRole } from "../auth/roles.ts";
import type { Database } from "../db/client.ts";
import {
  documentApprovals,
  documentConfirmations,
  documentFactRows,
  type StoredFactPart,
  users,
} from "../db/schema.ts";
import { LruCache } from "../model/lru.ts";
import type { ModelService } from "../model/model-service.ts";
import { loadProposalByRef } from "../proposals/store.ts";
import { type Schedule, schedule } from "../schedule.ts";
import type { RecordAudit, RefUpdateEvent } from "../write/audit.ts";
import {
  cameFromElsewhere,
  type DeclarationCache,
  type DocumentPlace,
  DocumentReader,
  documentChanges,
  isUnreadable,
  RefHistory,
  type RefMove,
} from "./history.ts";
import {
  type ApprovalRow,
  byWeight,
  type Compiled,
  type FactRow,
  factsOf,
  formerLines,
  isGivenUp,
  NO_RECORDS,
  type Standing,
  type StandingChange,
  standingOf,
  type TextDocument,
  type TextRecords,
  type VersionNames,
  weightiest,
} from "./standing.ts";

// Who stands behind a document's text, and what the text rests on (ADR-0049 §7, #558). App data in
// PostgreSQL: this file is its one writer. Every channel that moves `main` or a scenario tells it
// through the audit port ({@link approvedAudit}), so none can be forgotten.

const NOTHING: Compiled = {
  model: { elements: {}, relationships: [], propertyScales: {} } as unknown as CompanyModel,
  stepSequences: {},
};

interface ApprovalLog {
  info(object: object, message: string): void;
  error(object: object, message: string): void;
}

export interface DocumentApprovalsDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly log: ApprovalLog;
  readonly now?: () => Date;
  /** How long a sweep waits before it judges a branch: {@link SETTLE_MS}. */
  readonly settleMs?: number;
}

/** What `documentText` tells beside the text. */
export interface TextApproval {
  readonly approval: DocumentApproval | null;
  readonly confirmation: DocumentApproval | null;
  readonly basis: DocumentBasis[];
  /** What the answer is told from; `undefined` for a text nobody has let in. */
  readonly standing: Standing | undefined;
}

/** One text of a version: how it stands, and what that is told from. */
export interface TextState {
  readonly document: TextDocument;
  readonly state: DocumentStates[number]["state"];
  readonly standing: Standing | undefined;
}

const NOBODY: TextApproval = {
  approval: null,
  confirmation: null,
  basis: [],
  standing: undefined,
};

type DocumentStates = DocumentStatesResponse["documents"];

/**
 * Texts of a version without a record that are looked up in git for the list of its states: each costs a walk, and the sweep makes the
 * records soon. The rest reads „Übernommen“ without a mark until then.
 */
const UNRECORDED_MAX = 20;

/** Texts remembered as looked up in the history, over all heads. */
const EXAMINED = 10_000;

/** The states of versions kept in memory: „Anleitungen“, a process's page and the palette ask for the same one. */
const STATES = 16;

/** How often texts without a record are looked for, after the first time at startup. */
export const APPROVAL_SWEEP_INTERVAL_MS = 60 * 60_000;

/**
 * A branch moves first and its record is written right after. A sweep that saw the new head in between
 * would record less than the write itself knows, so it judges the heads it saw this long ago.
 */
const SETTLE_MS = 30_000;

/**
 * Commits looked at for the one that brought a text without a record: more than for the list of versions,
 * since a text nobody touched for years may lie under many changes of its neighbours.
 */
const MAX_COMMITS = 10_000;

/** Commits looked up for the writers of one update, one `git log` each: the write waits for them. */
const MAX_WRITER_LOOKUPS = 20;

/** Heads remembered with what their update recorded. */
const UPDATED_HEADS = 200;

/** Histories kept in memory, one for each head. */
const HISTORIES = 8;

/** `main` and the scenarios: a text that reaches one of them has been let in by somebody. */
function isApprovingRef(ref: string): boolean {
  const kind = refKind(ref);
  return kind === "main" || kind === "scenario";
}

/** The refs whose commits get a record later: whatever only a proposal holds has none. */
function isSharedRef(ref: string): boolean {
  const kind = refKind(ref);
  return isApprovingRef(ref) || kind === "snapshot" || kind === "demo";
}

/**
 * The audit port, telling the approvals about every ref update first (as `mirroredAudit` tells the mirror):
 * each update of every channel reaches it once, after its compare-and-swap (ADR-0021). It is waited for,
 * so whoever reads the document after a save sees who let it in; it never fails the write.
 */
export function approvedAudit(
  recordAudit: RecordAudit,
  approvals: Pick<DocumentApprovals, "refUpdated">,
): RecordAudit {
  return async (event, tx) => {
    if (event.type === "ref-update") await approvals.refUpdated(event);
    await recordAudit(event, tx);
  };
}

export class DocumentApprovals {
  private readonly db: Database;
  private readonly models: () => ModelService;
  private readonly log: ApprovalLog;
  private readonly now: () => Date;
  private readonly settleMs: number;
  private readonly histories = new Map<string, Promise<RefHistory>>();
  private readonly declarations: DeclarationCache = new Map();
  private readonly states = new LruCache<string, Promise<DocumentStates>>(STATES);
  /** Texts whose lines were looked up already ({@link sweepGivenUp}). */
  private readonly examined = new LruCache<string, true>(EXAMINED);
  /** Counts what was stored about texts, so no state older than a record is answered. */
  private revision = 0;
  /** The same without what an update of a branch records: that is about the update's own head only ({@link recordsAt}). */
  private words = 0;
  /** How often something was recorded for the head of an update. */
  private readonly updated = new LruCache<string, number>(UPDATED_HEADS);
  private stopped = false;
  /** The sweep running now; the next one waits for it. */
  private sweeping: Promise<void> = Promise.resolve();

  constructor(deps: DocumentApprovalsDeps) {
    this.db = deps.db;
    this.models = deps.models;
    this.log = deps.log;
    this.now = deps.now ?? (() => new Date());
    this.settleMs = deps.settleMs ?? SETTLE_MS;
  }

  // ------------------------------------------------------------------------------- recording

  /** Records what a ref update let in. Never fails: the write it follows has happened. */
  async refUpdated(event: RefUpdateEvent): Promise<void> {
    const { ref, new: head } = event;
    if (head === null) return;
    // Somebody may have looked at the head before the app had noted its own commit with the renames in it.
    this.histories.delete(head);
    this.recordsChanged(head);
    try {
      if (isApprovingRef(ref) && event.origin !== "ref") await this.recordUpdate(event, head);
      // Set onto commits that exist already: nobody let a text in, so the commits themselves tell.
      else if (isSharedRef(ref)) this.sweepLater([head], refKind(ref) === "demo" ? 0 : undefined);
    } catch (error) {
      this.log.error({ err: error, ref, commit: head }, "document approvals not recorded");
    }
  }

  private async recordUpdate(event: RefUpdateEvent, head: string): Promise<void> {
    const models = this.models();
    const { result: after } = await models.readCompiled(head);
    const documents = textDocuments(after.model);
    if (documents.length === 0) return;
    const old = event.old ?? (await this.startOf(event.ref, head));
    const before: Compiled = old === null ? NOTHING : (await models.readCompiled(old)).result;
    // Read anew: somebody may have looked at the head before this update was known.
    this.histories.delete(head);
    const history = await this.historyOf(head, { from: event.old, to: head });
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
    const contents = [...new Set(documents.map(({ content }) => content))];
    const byContent = await this.recordsOf(contents);
    const all = [...byContent.values()];
    const approvals = all.flatMap((records) => records.approvals);
    const facts = all.flatMap((records) => records.facts);
    // What a sweep read from this very commit counts only when another branch had the commit before:
    // else the sweep was quicker than this record of the write itself.
    const swept = [...approvals, ...facts].some((row) => row.commit === head && row.fromCommit);
    const elsewhere = swept && (await this.isOnAnother(event.ref, head));
    // Brought along: recorded on the other side of a merge, or on the branch this one follows.
    const brought = (row: ApprovalRow | FactRow, document: TextDocument) =>
      row.content === document.content &&
      (row.commit !== head || !row.fromCommit || elsewhere) &&
      history.contains(row.commit) &&
      (old === null || !history.reaches(old, row.commit)) &&
      history.laterKeys(row.document, row.commit).has(document.key);

    const person = await this.personOf(event);
    const at = this.now();
    const { newApprovals, newFacts } = await history.settle(() => {
      const newApprovals: (typeof documentApprovals.$inferInsert)[] = [];
      const newFacts: (typeof documentFactRows.$inferInsert)[] = [];
      for (const document of documents) {
        const known = then(document.key)
          .filter((element) => element.kind === "document")
          .sort(
            (a, b) =>
              Number(b.content === document.content) - Number(a.content === document.content),
          )[0];
        const same = known?.content === document.content;
        const merged = !same && approvals.some((row) => brought(row, document));
        const added = same || merged;
        const counting = added
          ? bestApproval(history, approvals, document.key, document.content, 0)
          : undefined;
        const along = facts.filter((row) => brought(row, document));
        const records = byContent.get(document.content) ?? NO_RECORDS;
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
            newFacts.push({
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
          newApprovals.push({
            document: document.key,
            content: document.content,
            commit: head,
            state: person.approves(document) ? "approved" : "taken-over",
            personId: person.id,
            personName: person.name,
            transport: event.actor?.transport ?? null,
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
                newFacts.push({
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
          newFacts.push({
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
      return { newApprovals, newFacts };
    });
    const files = new Map(documents.map(({ key, file }) => [key as string, file ?? ""]));
    const fileOf = ({ document }: { document: string }) => files.get(document) ?? "";
    const writers = await this.writersOf(event, head, history, newApprovals.map(fileOf));
    for (const approval of newApprovals) {
      const writer = writers.get(fileOf(approval));
      approval.writerId = writer?.id ?? null;
      approval.writerName = writer?.name ?? null;
    }
    await this.store(newApprovals, newFacts, head);
    if (newApprovals.length + newFacts.length > 0) {
      this.log.info(
        { ref: event.ref, commit: head, approvals: newApprovals.length, facts: newFacts.length },
        "document approvals recorded",
      );
    }
  }

  /** The version a new branch is compared with: where it left `main`. */
  private async startOf(ref: string, head: string): Promise<string | null> {
    if (refKind(ref) === "main") return null;
    const main = await this.models().resolve("main");
    return main === null ? null : this.models().mergeBase(main, head);
  }

  /**
   * Who wrote each of `files` last before this update let it in (ADR-0051): the author of the commit that changed it, never of a
   * merge that only brought it along. One `git log` when a single commit changed them all, as it is for a save, an import and
   * most proposals; else one for each, up to {@link MAX_WRITER_LOOKUPS}. Absent: a text that was there before, or not
   * looked up. Never fails: an approval without its writer is still one.
   */
  private async writersOf(
    event: RefUpdateEvent,
    head: string,
    history: RefHistory,
    files: readonly string[],
  ): Promise<ReadonlyMap<string, Writer>> {
    const writers = new Map<string, Writer>();
    const named = new Set(event.paths);
    const changed = [...new Set(files)].filter((file) => named.has(file));
    if (changed.length === 0) return writers;
    const models = this.models();
    const start = (event.proposal === undefined ? undefined : history.parentsOf(head)[1]) ?? head;
    let left = MAX_WRITER_LOOKUPS;
    /** The one commit that changed `paths`, through the merges that brought it; `undefined` for none or several. */
    const only = async (
      paths: readonly string[],
      most: number,
    ): Promise<PathCommit | undefined> => {
      let tip = start;
      while (left > 0) {
        left -= 1;
        const found = await models.commitsChanging(tip, paths, null, most);
        const { old } = event;
        const [commit, other] = found.filter(
          (one) => old === null || !history.reaches(old, one.commit),
        );
        if (commit === undefined || other !== undefined) return undefined;
        const [, brought] = history.parentsOf(commit.commit);
        if (brought === undefined) return commit;
        tip = brought;
      }
      return undefined;
    };
    try {
      const commits = new Map<string, PathCommit>();
      const all = await only(changed, 2);
      for (const file of changed) {
        const commit = all ?? (await only([file], 1));
        if (commit !== undefined) commits.set(file, commit);
      }
      const people = await this.peopleOf([...commits.values()]);
      for (const [file, { author }] of commits) {
        const person = people.get(author.email.toLowerCase());
        writers.set(file, person ?? { id: null, name: author.name || null });
      }
    } catch (error) {
      this.log.error({ err: error, commit: head }, "document approvals: writers not found");
    }
    return writers;
  }

  /** Who acts, and for which documents their word is the department's own (ADR-0049 §7). */
  private async personOf(event: RefUpdateEvent) {
    const { actor } = event;
    if (actor === null) return { id: null, name: null, approves: () => false };
    const [[user], access] = await Promise.all([
      this.db
        .select({ displayName: users.displayName, subject: users.subject })
        .from(users)
        .where(eq(users.id, actor.userId)),
      loadAuthContext(this.db, actor.userId, "session"),
    ]);
    const approves = ({ department }: ModelDocument) =>
      // After a crash nobody knows which roles the person had when they merged.
      event.recovered !== true &&
      (department === undefined
        ? access.role !== null && hasRole(access.role, "expert")
        : access.departments.includes(department.slice("org:".length)));
    return {
      id: user === undefined ? null : actor.userId,
      name: user === undefined ? null : (user.displayName ?? user.subject),
      approves,
    };
  }

  private async store(
    approvals: readonly (typeof documentApprovals.$inferInsert)[],
    facts: readonly (typeof documentFactRows.$inferInsert)[],
    /** The head of the update the rows are about; `false`: the caller stores more and says so once at its end. */
    tell?: string | false,
  ): Promise<void> {
    if (approvals.length + facts.length === 0) return;
    if (tell !== false) this.recordsChanged(tell);
    await this.db.transaction(async (tx) => {
      for (const row of approvals) {
        // A record made from the commit alone gives way to the one of the write; no other changes.
        const { document: _d, content: _c, commit: _o, ...set } = row;
        await tx
          .insert(documentApprovals)
          .values(row)
          .onConflictDoUpdate({
            target: [
              documentApprovals.document,
              documentApprovals.content,
              documentApprovals.commit,
            ],
            set,
            setWhere: and(eq(documentApprovals.fromCommit, true), sql`${row.fromCommit} = false`),
          });
      }
      for (const row of facts) {
        const { document: _d, content: _c, commit: _o, target: _t, step: _s, ...set } = row;
        await tx
          .insert(documentFactRows)
          .values(row)
          .onConflictDoUpdate({
            target: [
              documentFactRows.document,
              documentFactRows.content,
              documentFactRows.commit,
              documentFactRows.target,
              documentFactRows.step,
            ],
            set,
            setWhere: and(eq(documentFactRows.fromCommit, true), sql`${row.fromCommit} = false`),
          });
      }
    });
    if (tell !== false) this.recordsChanged(tell);
  }

  /**
   * Something was stored about a text: states told before are told anew. `head`: by the update of a branch to it, so only this
   * version has it.
   */
  recordsChanged(head?: string): void {
    this.revision += 1;
    if (head === undefined) this.words += 1;
    else this.updated.set(head, (this.updated.get(head) ?? 0) + 1);
  }

  /** Changes when something was stored that may count in the version `head`: with it, what is known about its texts is old. */
  recordsAt(head: string): string {
    return `${this.words}.${this.updated.get(head) ?? 0}`;
  }

  // --------------------------------------------------------------------------------- reading

  /** Who stands behind the text of `document` in the version `head`, what it rests on and what of that changed. */
  async approvalAt(ref: string, head: string, document: ModelDocument): Promise<TextApproval> {
    if (!hasText(document)) return NOBODY;
    const known =
      refKind(ref) === "proposal"
        ? await this.beforeProposal(ref, head, document)
        : { ref, head, base: head, document };
    if (known === null) return NOBODY;
    const here = await this.historyOf(head);
    const there = await this.historyOf(known.head);
    const records = await this.recordsWith(known.ref, there, known.document);
    const { result: compiled } = await this.models().readCompiled(head);
    const names = known.head === head ? here : namesInProposal(here, there, known.base);
    const work = () => standingOf(names, compiled, document, records);
    // Each of the two may ask for versions two branches left from.
    if (known.head !== head) await there.settle(work);
    const standing = await here.settle(work);
    if (standing === undefined) return NOBODY;
    const { approval, confirmation, lines } = standing;
    const [shown, confirmed] = await this.shown([
      approval,
      ...(confirmation === undefined ? [] : [confirmation]),
    ]);
    return {
      approval: shown ?? null,
      confirmation: confirmed ?? null,
      basis: lines.map(({ target, row }) => ({
        target,
        ...(row.step === "" ? {} : { step: row.step }),
        commit: row.commit,
        parts: row.parts.map((part) => ({ ...part, facts: [...part.facts] })),
      })),
      standing,
    };
  }

  /**
   * How every text of the version `head` stands (#571), as {@link approvalAt} tells it for one, from the stored records and
   * this version alone, and kept until a record is stored or, for a proposal, its target moves or it follows its scenario. A text
   * without a record reads „Übernommen“: the sweep gives it one.
   */
  async statesAt(ref: string, head: string): Promise<DocumentStates> {
    const proposal = refKind(ref) === "proposal" ? await loadProposalByRef(this.db, ref) : null;
    const target = proposal === null ? null : await this.models().resolve(proposal.targetRef);
    const source = proposal?.sourceHead ?? null;
    const key = `${this.revision} ${head} ${target ?? ""} ${source ?? ""}`;
    let states = this.states.get(key);
    if (states === undefined) {
      states = this.readStates(ref, head, target, source);
      this.states.set(key, states);
      const mine = states;
      states.catch(() => {
        if (this.states.get(key) === mine) this.states.delete(key);
      });
    }
    return states;
  }

  private async readStates(
    ref: string,
    head: string,
    target: string | null,
    source: string | null,
  ): Promise<DocumentStates> {
    const compiled = await this.models().compiledCommit(head);
    return (await this.standingsAt(ref, head, { target, source }, compiled)).map(
      ({ document, state, standing }) => ({
        document: document.key,
        state,
        changed: (standing?.changes.length ?? 0) > 0,
      }),
    );
  }

  /**
   * How every text of the version `head` of `main` or a scenario stands, for the list of what waits (#573): as {@link statesAt}, with what
   * the state is told from. Nothing of it is kept here, and the model does not push out those of the open pages.
   */
  async textsAt(ref: string, head: string): Promise<{ compiled: Compiled; texts: TextState[] }> {
    const compiled = await this.models().compiledAside(head);
    // Nor does its history: many scenarios are looked at one after the other.
    const history = () => this.histories.get(head) ?? RefHistory.read(this.historyDeps(), head);
    return {
      compiled,
      texts: await this.standingsAt(ref, head, { target: null, source: null }, compiled, history),
    };
  }

  private async standingsAt(
    ref: string,
    head: string,
    /** Of a proposal: the head it is for, and the one of the scenario it was made from. */
    { target, source }: { readonly target: string | null; readonly source: string | null },
    compiled: Compiled,
    history = () => this.historyOf(head),
  ): Promise<TextState[]> {
    const documents = textDocuments(compiled.model);
    if (documents.length === 0) return [];
    const [here, records] = await Promise.all([
      history(),
      this.recordsOf([...new Set(documents.map(({ content }) => content))]),
    ]);
    /** What git tells of texts without a record, by document: two with one text each have their own. */
    const looked = new Map<string, TextRecords>();
    const sides = target === null ? undefined : await this.sidesOf(here, target, source);
    const work = () =>
      documents.map((document) => {
        const known = sides === undefined ? { names: here } : sides.known(document);
        if (known === null) return { document, known, standing: undefined };
        const mine = looked.get(document.key) ?? records.get(document.content) ?? NO_RECORDS;
        return { document, known, standing: standingOf(known.names, compiled, document, mine) };
      });
    // As the page does: a rename beside a merge may need the version both sides left from.
    if (sides !== undefined) await sides.there?.settle(work);
    const first = await here.settle(work);
    // Texts nothing is recorded for, in an old or an adopted version: as the page tells them, for a few.
    const lacking = first.filter(({ known, standing }) => known !== null && standing === undefined);
    if (target === null && lacking.length > 0 && (await this.isShared(ref, head))) {
      for (const { document } of lacking.slice(0, UNRECORDED_MAX)) {
        looked.set(document.key, await this.recordsWith(ref, here, document));
      }
    }
    const found = lacking.length === 0 ? first : await here.settle(work);
    // A text without a record has been let in by nobody when only a proposal holds this commit.
    const unknown = found.some(({ known, standing }) => known !== null && standing === undefined);
    const shared = !unknown || (await this.isShared(ref, head));
    return found.map(({ document, known, standing }) => ({
      document,
      state:
        known === null
          ? "proposed"
          : (standing?.approval.state ?? (shared ? "taken-over" : "proposed")),
      standing,
    }));
  }

  /**
   * Those of `documents`, texts of the version `head`, that somebody confirmed there in a commit the older version `since` does not
   * have: a word given for the state of that version says nothing about what changed after it.
   */
  async confirmedSince(
    head: string,
    since: string,
    documents: readonly ModelDocument[],
  ): Promise<ReadonlySet<string>> {
    const texts = documents.filter(hasText);
    if (texts.length === 0) return new Set();
    const rows = await this.db
      .select()
      .from(documentConfirmations)
      .where(inArray(documentConfirmations.content, [...new Set(texts.map((one) => one.content))]));
    if (rows.length === 0) return new Set();
    const [here, there] = await Promise.all([this.historyOf(head), this.historyOf(since)]);
    const newer = rows.filter(({ commit }) => here.contains(commit) && !there.contains(commit));
    return here.settle(
      () =>
        new Set(
          texts
            .filter(({ key, content }) =>
              newer.some(
                (row) =>
                  row.content === content && here.laterKeys(row.document, row.commit).has(key),
              ),
            )
            .map(({ key }) => key),
        ),
    );
  }

  /** What {@link beforeProposal} finds, for every document of a proposal at once. */
  private async sidesOf(here: RefHistory, target: string, source: string | null) {
    const models = this.models();
    const base = await models.mergeBase(target, here.head);
    if (base === null) return { there: undefined, known: () => null };
    const [there, own, then, now, scenario] = await Promise.all([
      this.historyOf(target),
      models.compiledCommit(here.head),
      models.compiledCommit(base),
      models.compiledCommit(target),
      source === null ? null : models.compiledCommit(source),
    ]);
    const names = namesInProposal(here, there, base);
    return {
      there,
      known: (document: TextDocument): { names: VersionNames } | null => {
        const sides = counterparts(document.key, {
          here,
          there,
          base,
          ownModel: own.model,
          baseModel: then.model,
          otherModel: now.model,
        });
        if (sides.now?.content === document.content) return { names };
        if (sides.then?.content === document.content) return { names: here };
        if (source === null || scenario === null) return null;
        const models = { ownModel: own.model, baseModel: scenario.model };
        const inScenario = formerly(document.key, { here, base: source, ...models });
        return inScenario?.content === document.content ? { names: here } : null;
      },
    };
  }

  /** Where the version `head` of a proposal left the branch it is for; `null` for every other ref. */
  async baseOf(ref: string, head: string): Promise<string | null> {
    const target = await this.targetOf(ref);
    const other = target === null ? null : await this.models().resolve(target);
    return other === null ? null : this.models().mergeBase(other, head);
  }

  /** The branch a proposal is for; `null` for every other ref. */
  async targetOf(ref: string): Promise<string | null> {
    if (refKind(ref) !== "proposal") return null;
    return (await loadProposalByRef(this.db, ref))?.targetRef ?? null;
  }

  /**
   * A text of a proposal as it was let in before: in the version the proposal is for, or, when that has another text
   * by now, in the proposal's own. In a proposal made from a scenario a text as the scenario had it was let in there. `null` when
   * the proposal adds or changes it, also back to a text of long ago: that one was approved for its time, and nobody has let it in again.
   */
  private async beforeProposal(
    ref: string,
    head: string,
    document: TextDocument,
  ): Promise<{ ref: string; head: string; base: string; document: TextDocument } | null> {
    const models = this.models();
    const proposal = await loadProposalByRef(this.db, ref);
    const target = proposal === null ? null : await models.resolve(proposal.targetRef);
    if (proposal === null || target === null) return { ref, head, base: head, document };
    const base = await models.mergeBase(target, head);
    if (base === null) return null;
    const { then, now } = await this.across(document.key, head, base, target);
    // Word for word what the target has: let in there, however it got into the proposal.
    if (now !== undefined && hasText(now) && now.content === document.content) {
      return { ref: proposal.targetRef, head: target, base, document: now };
    }
    const own = { ref, head, base, document };
    if (then?.content === document.content) return own;
    const source = proposal.sourceHead;
    if (source === null) return null;
    const { then: inScenario } = await this.across(document.key, head, source, source);
    return inScenario?.content === document.content ? own : null;
  }

  /**
   * The same document on another branch: `then` as it was in `base`, where the two left each other, and `now` as it is in
   * `other`. A document that is new here has a counterpart only when the other branch has a new one of that key too.
   */
  private async across(
    key: string,
    head: string,
    base: string,
    other: string,
  ): Promise<{ then: ModelDocument | undefined; now: ModelDocument | undefined }> {
    const [here, there] = await Promise.all([this.historyOf(head), this.historyOf(other)]);
    const [ownModel, baseModel, otherModel] = await Promise.all(
      [head, base, other].map(async (at) => (await this.models().readCompiled(at)).result.model),
    );
    const sides = { here, there, base, ownModel, baseModel, otherModel } as Sides;
    const work = () => counterparts(key, sides);
    await there.settle(work);
    return here.settle(work);
  }

  /** The first of `keys` that is a document in the version `commit`. */
  private async documentAmong(
    commit: string,
    keys: Iterable<string>,
  ): Promise<ModelDocument | undefined> {
    const { model } = (await this.models().readCompiled(commit)).result;
    for (const key of keys) {
      const element = elementOf(model, key);
      if (element?.kind === "document") return element;
    }
    return undefined;
  }

  /**
   * The documents a printed key leads to today (#559), on `main` and in the scenario it was printed from: under
   * the key itself, else under what the app renamed it to since. A key printed from a scenario means the scenario's
   * document, and `main`'s is that one's counterpart: a key can stand for two documents while a scenario is open.
   * An archived scenario has no document to open, but still tells what it renamed.
   */
  async locate(
    key: string,
    scenario: string | undefined,
  ): Promise<{ main: ModelDocument | undefined; scenario: ModelDocument | undefined }> {
    const models = this.models();
    const [main, open] = await Promise.all([
      models.resolve("main"),
      scenario === undefined ? null : models.resolve(`scenario/${scenario}`),
    ]);
    const find = async (head: string) => {
      const itself = await this.documentAmong(head, [key]);
      if (itself !== undefined) return itself;
      const history = await this.historyOf(head);
      return this.documentAmong(head, await history.settle(() => history.keysSince(key)));
    };
    const side =
      open ?? (scenario === undefined ? null : await models.archivedScenarioHead(scenario));
    const there = side === null ? undefined : await find(side);
    const shown = open === null ? undefined : there;
    if (main === null) return { main: undefined, scenario: shown };
    const base = side === null || there === undefined ? null : await models.mergeBase(main, side);
    if (side === null || there === undefined || base === null) {
      return { main: await find(main), scenario: shown };
    }
    const { now } = await this.across(there.key, side, base, main);
    // The scenario is gone and never came to main: its own new document is none, main's of that key may be.
    return { main: now ?? (open === null ? await find(main) : undefined), scenario: shown };
  }

  /** What is known of a text in the version `history.head`: the records, and what only its commits tell. */
  private async recordsWith(
    ref: string,
    history: RefHistory,
    document: TextDocument,
  ): Promise<TextRecords> {
    const { content } = document;
    const records = (await this.recordsOf([content])).get(content) ?? NO_RECORDS;
    const { result: compiled } = await this.models().readCompiled(history.head);
    const row = await history.settle(() =>
      bestApproval(history, records.approvals, document.key, content, 0),
    );
    const missing = await this.missing(ref, history, compiled, document, row, records.facts);
    return {
      ...records,
      approvals: [
        ...records.approvals,
        ...(missing.approval === undefined ? [] : [missing.approval]),
      ],
      facts: [...records.facts, ...missing.facts],
    };
  }

  /** The versions of the text of `document`, newest first, each with who stands behind it. */
  async versionsAt(
    ref: string,
    head: string,
    document: ModelDocument,
  ): Promise<{ versions: DocumentVersion[]; complete: boolean }> {
    const history = await this.historyOf(head);
    const found: { commit: PathCommit; key: string; content: string; last: Version }[] = [];
    let complete = false;
    let skipped = false;
    /**
     * The newest version the text at hand stood in. An approval counts up to there: that of a push lies on the
     * pushed head, which may come after the commit that changed the text.
     */
    let last: Version = { history, index: 0, key: document.key };
    const changes = documentChanges(this.historyDeps(), history, placeOf(document), {
      reader: this.reader(),
    });
    for await (const change of changes) {
      const { commit, after, before, parent } = change;
      if (before?.content !== after.content) {
        if (after.content !== undefined) {
          if (found.length === DOCUMENT_VERSIONS_MAX) break;
          found.push({ commit, key: after.key, content: after.content, last });
        }
        if (before !== null && parent !== null) {
          const index = change.history.indexOf(parent) ?? change.index + 1;
          last = { history: change.history, index, key: before.key };
        }
      }
      if (change.skipped) skipped = true;
      if (before === null) {
        complete = !skipped && !(await cameFromElsewhere(this.models(), change));
      }
    }
    const records = await this.recordsOf([...new Set(found.map(({ content }) => content))]);
    const authors = await this.peopleOf(found.map(({ commit }) => commit));
    const rows = await Promise.all(
      found.map(async ({ commit, key, content, last }) => {
        const { approvals, confirmations } = records.get(content) ?? NO_RECORDS;
        const row = await last.history.settle(() => {
          const counts = countsAt(last.history, last.key, content, last.index);
          return weightiest(approvals.filter(counts), confirmations.filter(counts))?.approval;
        });
        if (row !== undefined) return row;
        return (await this.isShared(ref, commit.commit))
          ? fromCommit(commit, key, content, authors)
          : undefined;
      }),
    );
    const shown = new Map<ApprovalRow, DocumentApproval>();
    const known = rows.filter((row) => row !== undefined);
    for (const [index, approval] of (await this.shown(known)).entries()) {
      shown.set(known[index] as ApprovalRow, approval);
    }
    // What a proposal wrote itself is let in by nobody yet, also when it is a text of long ago; what its scenario brought was, there.
    const proposal = refKind(ref) === "proposal" ? await loadProposalByRef(this.db, ref) : null;
    const target = proposal === null ? null : await this.models().resolve(proposal.targetRef);
    const base = target === null ? null : await this.models().mergeBase(target, head);
    const letIn = [base, proposal?.sourceHead ?? null].filter((version) => version !== null);
    // The text at hand by whom its page names: the word that was given for its step as it is now goes first (#571).
    const [newest] = found;
    const current =
      proposal === null && newest !== undefined && newest.content === document.content
        ? (await this.approvalAt(ref, head, document)).approval
        : null;
    return {
      versions: found.map(({ commit, key, content }, index) => {
        const own =
          base !== null && !letIn.some((version) => history.reaches(version, commit.commit));
        const row = own ? undefined : rows[index];
        return {
          commit: commit.commit,
          at: isoDate(commit.date),
          author: commit.author.name || null,
          content,
          document: key as DocumentKey,
          approval:
            index === 0 && current !== null
              ? current
              : row === undefined
                ? null
                : (shown.get(row) ?? null),
        };
      }),
      complete,
    };
  }

  /** The approvals as the contract tells them, each person by their name of today. */
  private async shown(rows: readonly ApprovalRow[]): Promise<DocumentApproval[]> {
    const ids = [
      ...new Set(rows.flatMap(({ personId, writerId }) => [personId ?? [], writerId ?? []].flat())),
    ];
    const people =
      ids.length === 0
        ? []
        : await this.db
            .select({ id: users.id, displayName: users.displayName })
            .from(users)
            .where(inArray(users.id, ids));
    const names = new Map(people.map(({ id, displayName }) => [id, displayName]));
    const nameOf = (id: string | null, then: string | null) =>
      (id === null ? null : names.get(id)) ?? then;
    return rows.map((row) => {
      const writer = nameOf(row.writerId, row.writerName);
      return {
        state: row.state,
        person: nameOf(row.personId, row.personName),
        at: row.at.toISOString(),
        commit: row.commit,
        channel: row.transport,
        ...(writer === null
          ? {}
          : {
              writer,
              sameAsWriter: row.writerId !== null && row.writerId === row.personId,
            }),
      };
    });
  }

  // -------------------------------------------------------------------- from the commit alone

  /**
   * What no record tells of the text in the version `history.head`: its approval, when `row` is
   * absent, and the facts of each `describes` line without any. Both read from the commits that brought
   * them; nothing for a text that only a proposal holds.
   */
  private async missing(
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
    const changes = documentChanges(this.historyDeps(), history, placeOf(document), {
      reader,
      maxCommits: MAX_COMMITS,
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
  private async peopleOf(commits: readonly PathCommit[]): Promise<ReadonlyMap<string, Person>> {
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
  private async isShared(ref: string, commit: string): Promise<boolean> {
    return isSharedRef(ref) || this.isOnAnother(ref, commit);
  }

  /** Whether `main`, a scenario, a snapshot or a demo ref other than `ref` contains `commit`. */
  private async isOnAnother(ref: string, commit: string): Promise<boolean> {
    const models = this.models();
    for (const { name, commit: head } of await models.listRefs()) {
      if (name !== ref && isSharedRef(name) && (await models.isAncestor(commit, head))) return true;
    }
    return false;
  }

  // --------------------------------------------------------------------------------- sweeping

  /**
   * Before the server listens: looks at the heads as they are now, which no write is recording, and goes on in
   * the background, since an adopted repository may take a while.
   */
  async sweepAtStart(): Promise<void> {
    this.sweepLater(await this.sharedHeads(), 0);
  }

  /** Looks for texts without a record every {@link APPROVAL_SWEEP_INTERVAL_MS}. */
  schedule(intervalMs = APPROVAL_SWEEP_INTERVAL_MS): Schedule {
    return schedule({
      job: () => this.sweep(),
      intervalMs,
      onError: (error) => this.log.error({ err: error }, "document approvals: sweep failed"),
    });
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.sweeping;
  }

  private sweepLater(heads: readonly string[], settleMs: number | undefined): void {
    void this.sweep(heads, settleMs).catch((error: unknown) =>
      this.log.error({ err: error }, "document approvals: sweep failed"),
    );
  }

  /**
   * Gives every text at `heads` (default: of every shared ref) that has no record one from its commit: after a
   * crash between a commit and its record, in an adopted or restored repository, and for the demo company
   * beside the own data (ADR-0049 §7).
   */
  sweep(heads?: readonly string[], settleMs = this.settleMs): Promise<void> {
    const run = this.sweeping.then(async () => {
      const models = this.models();
      const seen = heads ?? (await this.sharedHeads());
      if (settleMs > 0) await this.pause(settleMs);
      for (const head of new Set(seen)) {
        if (this.stopped) return;
        try {
          // One `ls-tree`: a workspace without documents is compiled for nobody.
          if ((await models.readDocuments(head)).length > 0) await this.sweepHead(head);
        } catch (error) {
          // One old snapshot that cannot be read does not cost the others their records.
          this.log.error({ err: error, commit: head }, "document approvals: sweep failed");
        }
      }
      // Once every head has its records, since those of an older branch say what a newer one gave up.
      for (const head of new Set(seen)) {
        if (this.stopped) return;
        try {
          await this.sweepGivenUp(head);
        } catch (error) {
          this.log.error({ err: error, commit: head }, "document approvals: sweep failed");
        }
      }
    });
    this.sweeping = run.catch(() => undefined);
    return run;
  }

  private async sharedHeads(): Promise<string[]> {
    const refs = await this.models().listRefs();
    return refs.filter(({ name }) => isSharedRef(name)).map(({ commit }) => commit);
  }

  private async sweepHead(head: string): Promise<void> {
    const { result: compiled } = await this.models().readCompiled(head);
    const documents = textDocuments(compiled.model);
    if (documents.length === 0) return;
    const history = await this.historyOf(head);
    const contents = [...new Set(documents.map(({ content }) => content))];
    const [approvals, facts] = await Promise.all([
      this.approvalsOf(contents),
      this.factsOf(contents),
    ]);
    const reader = this.reader();
    const record = async (document: TextDocument) => {
      const row = await history.settle(() =>
        bestApproval(history, approvals, document.key, document.content, 0),
      );
      const missing = await this.missing("main", history, compiled, document, row, facts, reader);
      const { id: _, ...approval } = missing.approval ?? { id: 0 };
      await this.store(
        missing.approval === undefined ? [] : [approval as typeof documentApprovals.$inferInsert],
        missing.facts.map(({ id: __, ...fact }) => fact),
        false,
      );
      return (missing.approval === undefined ? 0 : 1) + missing.facts.length;
    };
    let recorded = 0;
    const failed: unknown[] = [];
    for (const document of documents) {
      if (this.stopped) return;
      try {
        recorded += await record(document);
      } catch (error) {
        failed.push(error);
      }
    }
    if (failed.length > 0) {
      this.log.error(
        { err: failed[0], commit: head, documents: failed.length },
        "document approvals: some documents not recorded",
      );
    }
    if (recorded > 0) {
      this.recordsChanged();
      this.log.info({ commit: head, recorded }, "document approvals recorded from commits");
    }
  }

  /**
   * Finds in the history of `head` which lines its documents gave up before that was recorded: with 0.6.0, by a push nobody saw, or in an
   * adopted repository. Only for a text that names a step as gone although it does not describe it any more; each once.
   */
  private async sweepGivenUp(head: string): Promise<void> {
    const models = this.models();
    if ((await models.readDocuments(head)).length === 0) return;
    const { result: compiled } = await models.readCompiled(head);
    const history = await this.historyOf(head);
    const documents = textDocuments(compiled.model);
    const records = await this.recordsOf([...new Set(documents.map(({ content }) => content))]);
    const standings = await history.settle(() =>
      documents.map((document) => ({
        document,
        changes:
          standingOf(history, compiled, document, records.get(document.content) ?? NO_RECORDS)
            ?.changes ?? [],
      })),
    );
    for (const { document, changes } of standings) {
      const former = changes.filter(
        ({ target, step }) =>
          !document.describes.some((line) => line.target === target && line.step === step),
      );
      const key = `${document.key} ${document.content} ${head}`;
      if (former.length === 0 || this.examined.has(key)) continue;
      if (this.stopped) return;
      this.examined.set(key, true);
      const rows = await this.givenUpIn(history, document, former);
      await this.store([], rows);
      if (rows.length > 0) {
        this.log.info({ commit: head, recorded: rows.length }, "document lines found given up");
      }
    }
  }

  /** For each line of `former` the commit that took it from the document, when its step was there still. */
  private async givenUpIn(
    history: RefHistory,
    document: TextDocument,
    former: readonly StandingChange[],
  ): Promise<(typeof documentFactRows.$inferInsert)[]> {
    const rows: (typeof documentFactRows.$inferInsert)[] = [];
    const open = new Set(former);
    const changes = documentChanges(this.historyDeps(), history, placeOf(document), {
      reader: this.reader(),
      maxCommits: MAX_COMMITS,
    });
    for await (const change of changes) {
      const { commit, after, before, parent, index } = change;
      for (const line of [...open]) {
        const { row } = line;
        const step = row.step === "" ? undefined : row.step;
        const names =
          parent === null || !change.history.reaches(parent, row.commit)
            ? new Set<string>()
            : await change.history.settle(() =>
                change.history.laterKeys(row.target, row.commit, change.history.indexOf(parent)),
              );
        const had = before?.describes.some((one) => names.has(one.target) && one.step === step);
        if (had !== true) continue;
        open.delete(line);
        const { result } = await this.models().readCompiled(commit.commit);
        const now = await change.history.settle(() =>
          change.history.laterKeys(row.target, row.commit, index),
        );
        const target = [...now].find((name) => isThere(result, document, name, step));
        if (target === undefined) continue;
        rows.push({
          document: after.key,
          content: document.content,
          commit: commit.commit,
          target,
          step: row.step,
          added: false,
          line: "given-up",
          parts: [],
          fromCommit: true,
        });
      }
      if (open.size === 0 || before?.content !== after.content) break;
    }
    return rows;
  }

  private async pause(ms: number): Promise<void> {
    const end = Date.now() + ms;
    while (!this.stopped && Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, Math.min(250, end - Date.now())).unref());
    }
  }

  // ---------------------------------------------------------------------------------- shared

  private reader(): DocumentReader {
    return new DocumentReader(this.models(), this.declarations);
  }

  private historyDeps() {
    return { models: this.models(), db: this.db };
  }

  /** The history of a version, kept for the last heads; the reports of readers read it too (ADR-0052 §5). */
  historyOf(head: string, update?: RefMove): Promise<RefHistory> {
    let reading = this.histories.get(head);
    if (reading === undefined) {
      reading = RefHistory.read(this.historyDeps(), head, update);
      this.histories.set(head, reading);
      const mine = reading;
      reading.catch(() => {
        if (this.histories.get(head) === mine) this.histories.delete(head);
      });
      const [oldest] = this.histories.keys();
      if (this.histories.size > HISTORIES && oldest !== undefined) this.histories.delete(oldest);
    }
    return reading;
  }

  /** Everything stored about texts, by their content ids. */
  private async recordsOf(contents: readonly string[]): Promise<ReadonlyMap<string, TextRecords>> {
    if (contents.length === 0) return new Map();
    const [approvals, facts, confirmations] = await Promise.all([
      this.approvalsOf(contents),
      this.factsOf(contents),
      this.db
        .select()
        .from(documentConfirmations)
        .where(inArray(documentConfirmations.content, [...contents])),
    ]);
    const [byApproval, byFact, byConfirmation] = [
      Map.groupBy(approvals, ({ content }) => content),
      Map.groupBy(facts, ({ content }) => content),
      Map.groupBy(confirmations, ({ content }) => content),
    ];
    return new Map(
      contents.map((content) => [
        content,
        {
          approvals: byApproval.get(content) ?? [],
          facts: byFact.get(content) ?? [],
          confirmations: byConfirmation.get(content) ?? [],
        },
      ]),
    );
  }

  private async approvalsOf(contents: readonly string[]): Promise<ApprovalRow[]> {
    if (contents.length === 0) return [];
    return this.db
      .select()
      .from(documentApprovals)
      .where(inArray(documentApprovals.content, [...contents]));
  }

  private async factsOf(contents: readonly string[]): Promise<FactRow[]> {
    if (contents.length === 0) return [];
    return this.db
      .select()
      .from(documentFactRows)
      .where(inArray(documentFactRows.content, [...contents]));
  }
}

/** One version of a history, and what the document is called in it. */
interface Version {
  readonly history: RefHistory;
  readonly index: number;
  readonly key: string;
}

interface Person {
  readonly id: string;
  readonly name: string;
}

/** Who wrote a text: a person of this install, or only the name its commit carries. */
interface Writer {
  readonly id: string | null;
  readonly name: string | null;
}

function hasText(document: ModelDocument): document is TextDocument {
  return document.content !== undefined;
}

function textDocuments(model: CompanyModel): TextDocument[] {
  return elementsOfKind(model, "document").filter(hasText);
}

function elementOf(model: CompanyModel, key: string) {
  return Object.hasOwn(model.elements, key) ? model.elements[key as ElementKey] : undefined;
}

function placeOf(document: ModelDocument): DocumentPlace {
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

const isoDate = (text: string) => dateOf(text).toISOString();

/** The record a commit alone allows: git does not say which role its author had. */
function fromCommit(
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

/** Whether a record is one of the text `content` of `document` as that was called in the version at `index`. */
function countsAt(history: RefHistory, document: string, content: string, index: number) {
  return (row: { document: string; content: string; commit: string }) =>
    row.content === content &&
    history.contains(row.commit, index) &&
    history.laterKeys(row.document, row.commit, index).has(document);
}

/** The weightiest approval of a text in the version at `index`, whatever it was given for. */
function bestApproval(
  history: RefHistory,
  rows: readonly ApprovalRow[],
  document: string,
  content: string,
  index: number,
): ApprovalRow | undefined {
  return rows.filter(countsAt(history, document, content, index)).sort(byWeight)[0];
}

/** Whether a version still has the process with the step, or the system, a line named. */
function isThere(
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

/** Two branches that left each other in `base`: each with its model. */
interface Sides {
  readonly here: RefHistory;
  readonly there: RefHistory;
  readonly base: string;
  readonly ownModel: CompanyModel;
  readonly baseModel: CompanyModel;
  readonly otherModel: CompanyModel;
}

/** What {@link DocumentApprovals.across} finds, from versions that are read already. */
function counterparts(
  key: string,
  sides: Sides,
): { then: ModelDocument | undefined; now: ModelDocument | undefined } {
  const { there, base, baseModel, otherModel } = sides;
  const then = formerly(key, sides);
  if (then !== undefined)
    return { then, now: documentIn(otherModel, there.laterKeys(then.key, base)) };
  const known = elementOf(baseModel, key);
  return { then, now: known === undefined ? documentIn(otherModel, [key]) : undefined };
}

/** The document `key` of a version as it was in `base`, an older one of the same history. */
function formerly(
  key: string,
  { here, base, ownModel, baseModel }: Pick<Sides, "here" | "base" | "ownModel" | "baseModel">,
): ModelDocument | undefined {
  return documentIn(
    baseModel,
    // A name whose element has another one here belongs to that one.
    here
      .earlierKeys(key, base)
      .flatMap(({ name, instead }) =>
        instead.some((one) => elementOf(ownModel, one) !== undefined) ? [] : [name],
      ),
  );
}

/** The first of `keys` that is a document of `model`. */
function documentIn(model: CompanyModel, keys: Iterable<string>): ModelDocument | undefined {
  for (const name of keys) {
    const element = elementOf(model, name);
    if (element?.kind === "document") return element;
  }
  return undefined;
}

/**
 * The names and commits of a proposal's version as it will be once merged: what its own history contains, and what the
 * branch it is for has got since they left each other in `base`.
 */
function namesInProposal(here: RefHistory, there: RefHistory, base: string): VersionNames {
  return {
    contains: (commit) => here.contains(commit) || there.contains(commit),
    reaches: (commit, other) => here.reaches(commit, other) || there.reaches(commit, other),
    laterKeys: (key, commit) => {
      if (here.contains(commit)) return here.laterKeys(key, commit);
      const names = [...there.laterKeys(key, commit)].flatMap((name) =>
        there.earlierKeys(name, base).map((earlier) => earlier.name),
      );
      return new Set(names.flatMap((name) => [...here.laterKeys(name, base)]));
    },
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
