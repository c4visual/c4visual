import type {
  DocumentApproval,
  DocumentBasis,
  DocumentStatesResponse,
  DocumentVersion,
} from "@c4visual/api-contract";
import { DOCUMENT_VERSIONS_MAX, refKind } from "@c4visual/api-contract";
import type { CompanyModel, DocumentKey, ModelDocument } from "@c4visual/model";
import type { PathCommit } from "@c4visual/workspace";
import { eq, inArray } from "drizzle-orm";
import { loadAuthContext } from "../auth/grants.ts";
import type { Database } from "../db/client.ts";
import { users } from "../db/schema.ts";
import { LruCache, remembered } from "../model/lru.ts";
import type { ModelService } from "../model/model-service.ts";
import { loadProposalByRef } from "../proposals/store.ts";
import type { Schedule } from "../schedule.ts";
import type { RecordAudit, RefUpdateEvent } from "../write/audit.ts";
import { type ApprovalLog, ApprovalSweep } from "./approval-sweep.ts";
import { CommitRecords, fromCommit, isoDate, isSharedRef, placeOf } from "./commit-records.ts";
import { isDemoOnly } from "./demo-word.ts";
import { cameFromElsewhere, documentChanges, isUnreadable } from "./document-walk.ts";
import { Histories } from "./histories.ts";
import { type RefHistory, settleAll } from "./history.ts";
import {
  across,
  type BranchDependencies,
  counterparts,
  formerly,
  namesInProposal,
} from "./other-branch.ts";
import { coverUnrecordedMerges, recordPushedMerges } from "./pushed-merges.ts";
import {
  type ApprovalRow,
  bestApproval,
  type Compiled,
  countsAt,
  hasText,
  NO_RECORDS,
  type Standing,
  standingOf,
  type TextDocument,
  type TextRecords,
  textDocuments,
  type VersionNames,
  weightiest,
} from "./standing.ts";
import { TextRecordStore } from "./text-records.ts";
import { recordsOfUpdate, type TextUpdate } from "./update-records.ts";
import { givesWord, isApprovingRef, speaksForOwner } from "./whose-word.ts";

// Who stands behind a document's text, and what the text rests on (ADR-0049 §7, #558). Every channel that moves `main` or a scenario
// tells it through the audit port ({@link approvedAudit}), so none can be forgotten. What an update records says
// `update-records.ts`, how a text stands `standing.ts`; this file reads for both and stores through `text-records.ts`.

const NOTHING: Compiled = {
  model: { elements: {}, relationships: [], propertyScales: {} } as unknown as CompanyModel,
  stepSequences: {},
};

export interface DocumentApprovalsDeps {
  readonly db: Database;
  readonly models: () => ModelService;
  readonly log: ApprovalLog;
  readonly now?: () => Date;
  /** How long a sweep waits before it judges a branch (`ApprovalSweepDeps.settleMs`). */
  readonly settleMs?: number;
  /** When a record that failed is tried again: {@link RETRY_AFTER_MS}. */
  readonly retryAfterMs?: readonly number[];
  /** How many texts without a record one request looks up: {@link UNRECORDED_MAX}. */
  readonly unrecordedMax?: number;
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
  /** As in `DocumentStatesResponse`. */
  readonly unsure?: true;
}

const NOBODY: TextApproval = {
  approval: null,
  confirmation: null,
  basis: [],
  standing: undefined,
};

export type DocumentStates = DocumentStatesResponse["documents"];

/** The branch a proposal is for, with its head (`null` when it is gone), and the head of the scenario it was made from. */
interface ProposalSide {
  readonly targetRef: string;
  readonly target: string | null;
  readonly source: string | null;
}

/** A text that was let in before the version at hand: the names that tell its records, and where it was let in. */
interface Known {
  readonly names: VersionNames;
  readonly letIn: {
    readonly ref: string;
    readonly history: RefHistory;
    readonly document: TextDocument;
  };
}

/**
 * Texts of a version without a record that are looked up in git for the list of its states: each costs a walk, and the sweep makes the
 * records soon. Until then the rest is `unsure`: it reads „Übernommen“ without a mark, or, in a version that no shared branch has, as nobody's.
 */
const UNRECORDED_MAX = 20;

/** Puts what an unsure answer waits for into the line of the sweep, unless it is there or it is too early for another try. */
type AskAgain = () => Promise<unknown>;

/** What is kept of a version: its states, and with some of them unsure the way to ask again. */
interface ToldStates {
  readonly states: DocumentStates;
  readonly askAgain: AskAgain | undefined;
}

/** The states of versions kept in memory: „Anleitungen“, a process's page and the palette ask for the same one. */
const STATES = 16;

/** Commits looked up for the writers of one update, one `git log` each: the write waits for them. */
const MAX_WRITER_LOOKUPS = 20;

/**
 * How long after a failure the record of an update is tried again. The commit alone does not tell that a KeyUser approved the text, and a
 * busy git or a database that restarts must not turn their word into „Übernommen“ for good. Three of them before a sweep reads the commit
 * (`SETTLE_MS`), whose records count when the update brought several.
 */
const RETRY_AFTER_MS = [2_000, 6_000, 12_000, 60_000];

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
  /** What is stored about texts; whoever stores a word for one does it here. */
  readonly records: TextRecordStore;
  /** The histories of versions; the reports of readers read them too (ADR-0052 §5). */
  readonly histories: Histories;
  private readonly commits: CommitRecords;
  private readonly sweeper: ApprovalSweep;
  /** Heads whose update is being recorded, or waits for another try: no sweep may read them meanwhile. */
  private readonly recording = new Set<string>();
  private readonly states = new LruCache<string, Promise<ToldStates>>(STATES);
  private readonly retryAfterMs: readonly number[];
  private readonly unrecordedMax: number;
  /** Records that failed and wait for their next try, each with what starts it at once. */
  private readonly waiting = new Map<Promise<void>, () => void>();
  private stopped = false;

  constructor(deps: DocumentApprovalsDeps) {
    const { db, models, log } = deps;
    this.db = db;
    this.models = models;
    this.log = log;
    this.now = deps.now ?? (() => new Date());
    this.retryAfterMs = deps.retryAfterMs ?? RETRY_AFTER_MS;
    this.unrecordedMax = deps.unrecordedMax ?? UNRECORDED_MAX;
    this.records = new TextRecordStore(db);
    this.histories = new Histories(() => ({ models: models(), db }));
    this.commits = new CommitRecords(db, models);
    const { histories, records, commits } = this;
    this.sweeper = new ApprovalSweep({
      models,
      histories,
      records,
      commits,
      log,
      now: deps.now,
      settleMs: deps.settleMs,
    });
  }

  // ------------------------------------------------------------------------------- recording

  /** Records what a ref update let in. Never fails: the write it follows has happened. What failed is tried again in the background. */
  refUpdated(event: RefUpdateEvent): Promise<void> {
    return this.record(event, 0);
  }

  private async record(event: RefUpdateEvent, tries: number): Promise<void> {
    const { ref, new: head } = event;
    if (head === null) return;
    this.recording.add(head);
    const errors: unknown[] = [];
    try {
      // Before any history of the head is read for good.
      await recordPushedMerges(this.db, this.models(), event);
    } catch (error) {
      errors.push(error);
      this.log.error({ err: error, ref, commit: head }, "pushed merges not recorded");
    }
    // Somebody may have looked at the head before the app had noted its own commit with the renames in it.
    if (tries === 0) this.histories.forget(head);
    // Later versions were read without what is stored only now.
    else this.histories.clear();
    // A later update may have moved `main` on before a second try.
    if (refKind(ref) === "main" && tries === 0) this.histories.mainAt(head);
    this.records.changed(head);
    try {
      if (isApprovingRef(ref) && event.origin !== "ref") {
        await this.recordUpdate(event, head);
        this.sweeper.goesOn(event.old, head);
      }
      // Set onto commits that exist already: nobody let a text in, so the commits themselves tell.
      else if (isSharedRef(ref) && tries === 0)
        this.sweeper.later([head], refKind(ref) === "demo" ? 0 : undefined);
    } catch (error) {
      errors.push(error);
      this.log.error({ err: error, ref, commit: head }, "document approvals not recorded");
    }
    // A version that cannot be read stays so.
    if (!errors.some((error) => !isUnreadable(error)) || !this.retry(event, tries))
      this.recording.delete(head);
  }

  /** `false`: it was the last try. */
  private retry(event: RefUpdateEvent, tries: number): boolean {
    const wait = this.retryAfterMs[tries];
    if (wait === undefined || this.stopped) return false;
    let now = () => {};
    const due = new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, wait);
      timer.unref();
      now = () => {
        clearTimeout(timer);
        resolve();
      };
    });
    const again = due.then(() => this.record(event, tries + 1));
    this.waiting.set(again, now);
    void again.finally(() => this.waiting.delete(again));
    return true;
  }

  private async recordUpdate(event: RefUpdateEvent, head: string): Promise<void> {
    const models = this.models();
    const { result: after } = await models.readCompiled(head);
    const documents = textDocuments(after.model);
    if (documents.length === 0) return;
    const old = event.old ?? (await this.startOf(event.ref, head));
    const before: Compiled = old === null ? NOTHING : (await models.readCompiled(old)).result;
    const history = await this.histories.afterUpdate(head);
    const contents = [...new Set(documents.map(({ content }) => content))];
    const stored = await this.records.of(contents);
    // What a sweep read from this very commit counts only when another branch had the commit before:
    // else the sweep was quicker than this record of the write itself.
    const swept = [...stored.values()].some(({ approvals, facts }) =>
      [...approvals, ...facts].some((row) => row.commit === head && row.fromCommit),
    );
    const update: TextUpdate = {
      history,
      head,
      old,
      before,
      after,
      stored,
      elsewhere: swept && (await this.commits.isOnAnother(event.ref, head)),
      by: { ...(await this.personOf(event)), transport: event.actor?.transport ?? null },
      at: this.now(),
    };
    const { approvals, facts } = await history.settle(() => recordsOfUpdate(update));
    const files = new Map(documents.map(({ key, file }) => [key as string, file ?? ""]));
    const fileOf = ({ document }: { document: string }) => files.get(document) ?? "";
    const writers = await this.writersOf(event, head, history, approvals.map(fileOf));
    for (const approval of approvals) {
      const writer = writers.get(fileOf(approval));
      approval.writerId = writer?.id ?? null;
      approval.writerName = writer?.name ?? null;
    }
    await this.records.add(approvals, facts, head);
    if (approvals.length + facts.length > 0) {
      this.log.info(
        { ref: event.ref, commit: head, approvals: approvals.length, facts: facts.length },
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
      const people = await this.commits.peopleOf([...commits.values()]);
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
    const { role, departments } = access;
    // After a crash nobody knows which roles the person had when they merged.
    const counts = event.recovered !== true && givesWord(actor);
    const approves = (document: ModelDocument) =>
      speaksForOwner({ role, departments, counts }, document);
    return {
      id: user === undefined ? null : actor.userId,
      name: user === undefined ? null : (user.displayName ?? user.subject),
      approves,
    };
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
    const here = await this.histories.at(head);
    const there = await this.histories.at(known.head);
    const records = await this.recordsWith(known.ref, there, known.document);
    const { result: compiled } = await this.models().readCompiled(head);
    const names = known.head === head ? here : namesInProposal(here, there, known.base);
    // Each of the two may ask for versions two branches left from.
    const standing = await settleAll([here, there], () =>
      standingOf(names, compiled, document, records),
    );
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
   * without a record reads „Übernommen“: the sweep gives it one. An answer that waits for a sweep asks for it whenever somebody reads it: one that has failed is tried again in time.
   */
  async statesAt(ref: string, head: string): Promise<DocumentStates> {
    const side = await this.sideOf(ref);
    const key = `${this.told()} ${head} ${side?.target ?? ""} ${side?.source ?? ""}`;
    const { states, askAgain } = await remembered(this.states, key, () =>
      this.readStates(ref, head, side),
    );
    await askAgain?.();
    return states;
  }

  /** Another one, and what was told of the texts is old. */
  private told(): string {
    return `${this.records.revision}.${this.sweeper.seen}`;
  }

  private async readStates(
    ref: string,
    head: string,
    side: ProposalSide | null,
  ): Promise<ToldStates> {
    const compiled = await this.models().compiledCommit(head);
    const { texts, askAgain } = await this.standingsAt(ref, head, side, compiled);
    const states = texts.map(({ document, state, standing, unsure }) => ({
      document: document.key,
      state,
      changed: (standing?.changes.length ?? 0) > 0,
      ...(standing !== undefined && isDemoOnly(standing) ? { demo: true as const } : {}),
      ...(unsure === true ? { unsure } : {}),
    }));
    return { states, askAgain };
  }

  /**
   * How every text of the version `head` of `main` or a scenario stands, for the list of what waits (#573): as {@link statesAt}, with what
   * the state is told from. Nothing of it is kept here, and the model does not push out those of the open pages.
   */
  async textsAt(ref: string, head: string): Promise<{ compiled: Compiled; texts: TextState[] }> {
    const compiled = await this.models().compiledAside(head);
    // Nor does its history: many scenarios are looked at one after the other.
    const history = () => this.histories.aside(head);
    const { texts } = await this.standingsAt(ref, head, null, compiled, history);
    return { compiled, texts };
  }

  private async standingsAt(
    ref: string,
    head: string,
    side: ProposalSide | null,
    compiled: Compiled,
    history = () => this.histories.at(head),
  ): Promise<{ readonly texts: TextState[]; readonly askAgain?: AskAgain | undefined }> {
    const documents = textDocuments(compiled.model);
    if (documents.length === 0) return { texts: [] };
    const told = this.told();
    const [here, records] = await Promise.all([
      history(),
      this.records.of([...new Set(documents.map(({ content }) => content))]),
    ]);
    /** What git tells of texts without a record, by document: two with one text each have their own. */
    const looked = new Map<string, TextRecords>();
    const sides =
      side === null || side.target === null
        ? undefined
        : await this.sidesOf(ref, here, { ...side, target: side.target });
    const work = () =>
      documents.map((document) => {
        const known =
          sides === undefined
            ? { names: here, letIn: { ref, history: here, document } }
            : sides.known(document);
        if (known === null) return { document, known, standing: undefined };
        const mine = looked.get(document.key) ?? records.get(document.content) ?? NO_RECORDS;
        return { document, known, standing: standingOf(known.names, compiled, document, mine) };
      });
    // As the page does: a rename beside a merge may need the version both sides left from.
    const settled = () => settleAll([here, ...(sides?.there ?? [])], work);
    const first = await settled();
    // Texts nothing is recorded for, in an old or an adopted version: as the page tells them, for a few, where they were let in.
    const lacking = first.filter(({ known, standing }) => known !== null && standing === undefined);
    for (const { document, known } of lacking.slice(0, this.unrecordedMax)) {
      if (known === null) continue;
      const { letIn } = known;
      looked.set(document.key, await this.recordsWith(letIn.ref, letIn.history, letIn.document));
    }
    const found = lacking.length === 0 ? first : await settled();
    // What is still without one was let in by nobody when only a proposal holds this commit; one of a proposal that was not looked up
    // came from where it was let in.
    const unknown = found.some(({ known, standing }) => known !== null && standing === undefined);
    const shared = !unknown || (await this.commits.isShared(ref, head));
    const isLetIn = ({ key }: TextDocument) => shared || (sides !== undefined && !looked.has(key));
    const guessed = found.filter(
      ({ document, known, standing }) =>
        known !== null && standing === undefined && !looked.has(document.key),
    );
    // A shared version gets its records from a sweep; in any other one what is left once all of those were looked at is nobody's.
    const isAhead = () => this.sweeper.isAhead(head, shared, (one) => this.recording.has(one));
    const isUnsure =
      guessed.length > 0 &&
      ((await isAhead()) ||
        // The sweep came to its end while this was worked out: what was read before is old, and the next answer has it.
        this.told() !== told);
    const unsure = new Set(isUnsure ? guessed.map(({ document }) => document.key) : []);
    const texts = found.map(
      ({ document, known, standing }): TextState => ({
        document,
        state:
          known === null
            ? "proposed"
            : (standing?.approval.state ?? (isLetIn(document) ? "taken-over" : "proposed")),
        standing,
        ...(unsure.has(document.key) ? { unsure: true as const } : {}),
      }),
    );
    return { texts, askAgain: isUnsure ? isAhead : undefined };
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
    const rows = await this.records.confirmationsOf([...new Set(texts.map((one) => one.content))]);
    if (rows.length === 0) return new Set();
    const [here, there] = await Promise.all([this.histories.at(head), this.histories.at(since)]);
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
  private async sidesOf(
    ref: string,
    here: RefHistory,
    { targetRef, target, source }: ProposalSide & { readonly target: string },
  ): Promise<{ there: RefHistory[]; known: (document: TextDocument) => Known | null }> {
    const models = this.models();
    const base = await models.mergeBase(target, here.head);
    if (base === null) return { there: [], known: () => null };
    const [there, mine, then, now, scenario] = await Promise.all([
      this.histories.at(target),
      models.compiledCommit(here.head),
      models.compiledCommit(base),
      models.compiledCommit(target),
      source === null ? null : models.compiledCommit(source),
    ]);
    const names = namesInProposal(here, there, base);
    return {
      there: [there],
      known: (document) => {
        const own = { names: here, letIn: { ref, history: here, document } };
        const sides = counterparts(document.key, {
          here,
          there,
          base,
          ownModel: mine.model,
          baseModel: then.model,
          otherModel: now.model,
        });
        const { now: same } = sides;
        if (same !== undefined && hasText(same) && same.content === document.content) {
          return { names, letIn: { ref: targetRef, history: there, document: same } };
        }
        if (sides.then?.content === document.content) return own;
        if (source === null || scenario === null) return null;
        const models = { ownModel: mine.model, baseModel: scenario.model };
        const inScenario = formerly(document.key, { here, base: source, ...models });
        return inScenario?.content === document.content ? own : null;
      },
    };
  }

  /** Where a proposal comes from and goes to; `null` for every other ref. */
  private async sideOf(ref: string): Promise<ProposalSide | null> {
    const proposal = refKind(ref) === "proposal" ? await loadProposalByRef(this.db, ref) : null;
    if (proposal === null) return null;
    const { targetRef, sourceHead: source } = proposal;
    return { targetRef, target: await this.models().resolve(targetRef), source };
  }

  /** Where the version `head` of a proposal left the branch it is for; `null` for every other ref. */
  async baseOf(ref: string, head: string): Promise<string | null> {
    const target = (await this.sideOf(ref))?.target ?? null;
    return target === null ? null : this.models().mergeBase(target, head);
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
    const side = await this.sideOf(ref);
    if (side === null || side.target === null) return { ref, head, base: head, document };
    const { targetRef, target, source } = side;
    const base = await models.mergeBase(target, head);
    if (base === null) return null;
    const { then, now } = await across(this.branches(), document.key, head, base, target);
    // Word for word what the target has: let in there, however it got into the proposal.
    if (now !== undefined && hasText(now) && now.content === document.content) {
      return { ref: targetRef, head: target, base, document: now };
    }
    const own = { ref, head, base, document };
    if (then?.content === document.content) return own;
    if (source === null) return null;
    const { then: inScenario } = await across(this.branches(), document.key, head, source, source);
    return inScenario?.content === document.content ? own : null;
  }

  /** What is known of a text in the version `history.head`: the records, and what only its commits tell. */
  private async recordsWith(
    ref: string,
    history: RefHistory,
    document: TextDocument,
  ): Promise<TextRecords> {
    const { content } = document;
    const records = (await this.records.of([content])).get(content) ?? NO_RECORDS;
    const { result: compiled } = await this.models().readCompiled(history.head);
    const row = await history.settle(() =>
      bestApproval(history, records.approvals, document.key, content, 0),
    );
    const missing = await this.commits.missing(
      ref,
      history,
      compiled,
      document,
      row,
      records.facts,
    );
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
    const history = await this.histories.at(head);
    const found: { commit: PathCommit; key: string; content: string; last: Version }[] = [];
    let complete = false;
    let skipped = false;
    /**
     * The newest version the text at hand stood in. An approval counts up to there: that of a push lies on the
     * pushed head, which may come after the commit that changed the text.
     */
    let last: Version = { history, index: 0, key: document.key };
    const changes = documentChanges(this.models(), history, placeOf(document), {
      reader: this.commits.reader(),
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
    // What a proposal wrote itself is let in by nobody yet, also when it is a text of long ago; what its scenario brought was, there.
    const side = await this.sideOf(ref);
    const target = side?.target ?? null;
    const base = target === null ? null : await this.models().mergeBase(target, head);
    const letIn = [base, side?.source ?? null].filter((version) => version !== null);
    const isOwn = ({ commit }: PathCommit) =>
      base !== null && !letIn.some((version) => history.reaches(version, commit));
    const records = await this.records.of([...new Set(found.map(({ content }) => content))]);
    const authors = await this.commits.peopleOf(found.map(({ commit }) => commit));
    const rows = await Promise.all(
      found.map(async ({ commit, key, content, last }) => {
        // Nor is anything looked up for it: whether another branch has a commit costs a git process for each branch.
        if (isOwn(commit)) return undefined;
        const { approvals, confirmations } = records.get(content) ?? NO_RECORDS;
        const row = await last.history.settle(() => {
          const counts = countsAt(last.history, last.key, content, last.index);
          return weightiest(approvals.filter(counts), confirmations.filter(counts))?.approval;
        });
        if (row !== undefined) return row;
        return (await this.commits.isShared(ref, commit.commit))
          ? fromCommit(commit, key, content, authors)
          : undefined;
      }),
    );
    const shown = new Map<ApprovalRow, DocumentApproval>();
    const known = rows.filter((row) => row !== undefined);
    for (const [index, approval] of (await this.shown(known)).entries()) {
      shown.set(known[index] as ApprovalRow, approval);
    }
    // The text at hand by whom its page names: the word that was given for its step as it is now goes first (#571).
    const [newest] = found;
    const current =
      side === null && newest !== undefined && newest.content === document.content
        ? (await this.approvalAt(ref, head, document)).approval
        : null;
    return {
      versions: found.map(({ commit, key, content }, index) => {
        const row = rows[index];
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

  // --------------------------------------------------------------------------------- sweeping

  /** {@link ApprovalSweep.atStart}. */
  async sweepAtStart(): Promise<void> {
    const main = await this.models().resolve("main");
    if (main !== null) this.histories.mainAt(main);
    try {
      await coverUnrecordedMerges(this.db, this.models());
    } catch (error) {
      this.log.error({ err: error }, "pushed merges not recorded");
    }
    await this.sweeper.atStart();
  }

  /** {@link ApprovalSweep.schedule}. */
  schedule(intervalMs?: number): Schedule {
    return this.sweeper.schedule(intervalMs);
  }

  /** {@link ApprovalSweep.run}. */
  sweep(heads?: readonly string[], settleMs?: number): Promise<void> {
    return this.sweeper.run(heads, settleMs);
  }

  /** Records that wait for their next try get it now: after a restart only the commit would tell. */
  async stop(): Promise<void> {
    this.stopped = true;
    for (const now of this.waiting.values()) now();
    await Promise.all([...this.waiting.keys(), this.sweeper.stop()]);
  }

  /** The history of a version, kept for the last heads. */
  historyOf(head: string): Promise<RefHistory> {
    return this.histories.at(head);
  }

  /** {@link TextRecordStore.at}. */
  recordsAt(head: string): string {
    return this.records.at(head);
  }

  private branches(): BranchDependencies {
    return { models: this.models(), histories: this.histories };
  }
}

/** One version of a history, and what the document is called in it. */
interface Version {
  readonly history: RefHistory;
  readonly index: number;
  readonly key: string;
}

/** Who wrote a text: a person of this install, or only the name its commit carries. */
interface Writer {
  readonly id: string | null;
  readonly name: string | null;
}
