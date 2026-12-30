import { LruCache } from "../model/lru.ts";
import type { ModelService } from "../model/model-service.ts";
import { type Schedule, schedule } from "../schedule.ts";
import { type CommitRecords, isSharedRef, MAX_COMMITS, placeOf } from "./commit-records.ts";
import { documentChanges } from "./document-walk.ts";
import type { Histories } from "./histories.ts";
import type { RefHistory } from "./history.ts";
import {
  bestApproval,
  isThere,
  NO_RECORDS,
  type StandingChange,
  standingOf,
  type TextDocument,
  textDocuments,
} from "./standing.ts";
import type { TextRecordStore } from "./text-records.ts";
import type { NewApproval, NewFact } from "./update-records.ts";

// Gives every text of `main`, the scenarios, the snapshots and the demo a record, from its commit when nothing was recorded.

export interface ApprovalLog {
  info(object: object, message: string): void;
  error(object: object, message: string): void;
}

export interface ApprovalSweepDeps {
  readonly models: () => ModelService;
  readonly histories: Histories;
  readonly records: TextRecordStore;
  readonly commits: CommitRecords;
  readonly log: ApprovalLog;
  readonly now?: (() => Date) | undefined;
  /** How long a sweep waits before it judges a branch: {@link SETTLE_MS}. */
  readonly settleMs?: number | undefined;
}

/** So often a long sweep has what is told of the texts made anew: in a large adopted repository nobody waits for the last one, and each time costs some walks. */
const TELL_AFTER_MS = 30_000;

/** When a head that failed is looked at again while somebody asks for it; after the last time only the hourly sweep does. */
const AGAIN_AFTER_MS = [60_000, 5 * 60_000, 15 * 60_000];

/** Versions remembered as looked at, beside the heads of today: old ones somebody has opened. */
const THROUGH = 2000;

/** Texts remembered as looked up in the history, over all heads. */
const EXAMINED = 10_000;

/** Heads remembered as finished: more than a company has snapshots and scenarios. */
const FINISHED = 1000;

/**
 * How long a finished head is left out. What an update of another branch stored can count there as well, when that branch only now reaches a
 * commit this head has for long: {@link TextRecordStore.at} does not tell, so each head is looked at once a day in any case.
 */
export const FINISHED_FOR_MS = 24 * 60 * 60_000;

/** How often texts without a record are looked for, after the first time at startup. */
export const APPROVAL_SWEEP_INTERVAL_MS = 60 * 60_000;

/**
 * A branch moves first and its record is written right after. A sweep that saw the new head in between
 * would record less than the write itself knows, so it judges the heads it saw this long ago.
 */
const SETTLE_MS = 30_000;

interface Look {
  readonly records: string;
  readonly at: number;
}

export class ApprovalSweep {
  private readonly models: () => ModelService;
  private readonly histories: Histories;
  private readonly records: TextRecordStore;
  private readonly commits: CommitRecords;
  private readonly log: ApprovalLog;
  private readonly now: () => Date;
  private readonly settleMs: number;
  /** Texts whose lines were looked up already ({@link sweepGivenUp}). */
  private readonly examined = new LruCache<string, true>(EXAMINED);
  /** Heads that were looked at completely: when, and what was stored then ({@link TextRecordStore.at}). */
  private readonly finished = new LruCache<string, Look>(FINISHED);
  /** Versions a sweep has gone through in this process: what is without a record there will not get one by waiting. The latest last. */
  private readonly through = new Set<string>();
  /** Versions in a sweep that waits or runs. */
  private readonly inLine = new Set<string>();
  /** Versions somebody waits for ({@link isAhead}); one sweep takes all that have come together. */
  private readonly asked = new Set<string>();
  /** Versions whose sweep failed: how often, and when the next try may be. */
  private readonly failed = new Map<string, { readonly tries: number; readonly next: number }>();
  private stopped = false;
  /** The sweep running now; the next one waits for it. */
  private sweeping: Promise<void> = Promise.resolve();

  constructor(deps: ApprovalSweepDeps) {
    this.models = deps.models;
    this.histories = deps.histories;
    this.records = deps.records;
    this.commits = deps.commits;
    this.log = deps.log;
    this.now = deps.now ?? (() => new Date());
    this.settleMs = deps.settleMs ?? SETTLE_MS;
  }

  /**
   * Before the server listens: looks at the heads as they are now, which no write is recording, and goes on in
   * the background, since an adopted repository may take a while.
   */
  async atStart(): Promise<void> {
    this.later(await this.sharedHeads(), 0);
  }

  /** Looks for texts without a record every {@link APPROVAL_SWEEP_INTERVAL_MS}. */
  schedule(intervalMs = APPROVAL_SWEEP_INTERVAL_MS): Schedule {
    return schedule({
      job: () => this.hourly(),
      intervalMs,
      onError: (error) => this.log.error({ err: error }, "document approvals: sweep failed"),
    });
  }

  /** {@link run} for the shared heads that were not looked at completely within a day, or about which something was stored since. */
  async hourly(): Promise<void> {
    const heads = await this.sharedHeads();
    const since = this.now().getTime() - FINISHED_FOR_MS;
    await this.run(
      heads.filter((head) => {
        const look = this.finished.get(head);
        return look === undefined || look.at <= since || look.records !== this.records.at(head);
      }),
    );
  }

  async stop(): Promise<void> {
    this.stopped = true;
    await this.sweeping;
  }

  /** Changes whenever another version was looked at to its end: with it, what was told as a guess is old, also where nothing was found. */
  seen = 0;

  /**
   * Whether waiting may still tell something of the texts of `head`, a version that a shared branch has (`isShared`) or not: such a one is looked at itself; in any other one a text
   * was let in by nobody once all shared heads were looked at. What was not looked at yet goes into the next sweep, unless its write is still being recorded (`isBusy`): the sweep
   * knows less than that does.
   */
  async isAhead(
    head: string,
    isShared: boolean,
    isBusy: (head: string) => boolean,
  ): Promise<boolean> {
    const open = (isShared ? [head] : await this.sharedHeads()).filter(
      (one) => !this.through.has(one),
    );
    const now = this.now().getTime();
    for (const one of open)
      if (!this.inLine.has(one) && !isBusy(one) && (this.failed.get(one)?.next ?? 0) <= now)
        this.ask(one);
    return open.length > 0;
  }

  private ask(head: string): void {
    if (this.stopped || this.asked.has(head)) return;
    this.asked.add(head);
    if (this.asked.size > 1) return;
    // The first one asks for a sweep, and those that come until it begins go along.
    const heads = async () => {
      const all = [...this.asked].filter((one) => !this.through.has(one));
      this.asked.clear();
      return all;
    };
    void this.run(heads).catch((error: unknown) =>
      this.log.error({ err: error }, "document approvals: sweep failed"),
    );
  }

  /** The app has moved a branch and recorded what that brought: its new head holds nothing else that waits for a sweep. */
  goesOn(from: string | null, to: string): void {
    if (from !== null && this.through.has(from)) this.isThrough(to);
  }

  private isThrough(head: string): void {
    this.failed.delete(head);
    if (this.through.has(head)) return;
    this.through.add(head);
    this.seen += 1;
    const [oldest] = this.through;
    if (this.through.size > THROUGH && oldest !== undefined) this.through.delete(oldest);
  }

  /** One that fails again and again counts as looked at in the end, or its lists would wait for ever; the log says why. */
  private hasFailed(head: string): void {
    const tries = (this.failed.get(head)?.tries ?? 0) + 1;
    const wait = AGAIN_AFTER_MS[tries - 1];
    if (wait === undefined) this.isThrough(head);
    else this.failed.set(head, { tries, next: this.now().getTime() + wait });
  }

  /** Looks at `heads` in the background. */
  later(heads: readonly string[], settleMs: number | undefined): void {
    void this.run(heads, settleMs).catch((error: unknown) =>
      this.log.error({ err: error }, "document approvals: sweep failed"),
    );
  }

  /**
   * Gives every text at `heads` (default: of every shared ref) that has no record one from its commit: after a
   * crash between a commit and its record, in an adopted or restored repository, and for the demo company
   * beside the own data (ADR-0049 §7).
   */
  run(
    heads?: readonly string[] | (() => Promise<readonly string[]>),
    settleMs = this.settleMs,
  ): Promise<void> {
    const known = typeof heads === "function" ? [] : (heads ?? []);
    for (const head of known) this.inLine.add(head);
    const run = this.sweeping.then(async () => {
      const models = this.models();
      if (typeof heads === "function" && settleMs > 0) await this.pause(settleMs);
      const seen = new Set(
        typeof heads === "function" ? await heads() : (heads ?? (await this.sharedHeads())),
      );
      for (const head of seen) this.inLine.add(head);
      if (typeof heads !== "function" && settleMs > 0) await this.pause(settleMs);
      /** The heads that go well, each with what was stored before it was looked at. */
      const done = new Map<string, Look>();
      for (const head of seen) {
        if (this.stopped) return;
        const look = { records: this.records.at(head), at: this.now().getTime() };
        try {
          // One `ls-tree`: a workspace without documents is compiled for nobody.
          const empty = (await models.readDocuments(head)).length === 0;
          if (empty || (await this.sweepHead(head))) {
            done.set(head, look);
            this.isThrough(head);
          } else if (!this.stopped) this.hasFailed(head);
        } catch (error) {
          this.hasFailed(head);
          // One old snapshot that cannot be read does not cost the others their records.
          this.log.error({ err: error, commit: head }, "document approvals: sweep failed");
        }
        this.inLine.delete(head);
      }
      // Once every head has its records, since those of an older branch say what a newer one gave up.
      for (const head of seen) {
        if (this.stopped) return;
        try {
          await this.sweepGivenUp(head);
          const look = done.get(head);
          if (look !== undefined) this.finished.set(head, look);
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

  /** `false` when some of its documents failed or the sweep was stopped. */
  private async sweepHead(head: string): Promise<boolean> {
    const compiled = await this.models().compiledAside(head);
    const documents = textDocuments(compiled.model);
    if (documents.length === 0) return true;
    const history = await this.histories.aside(head);
    const contents = [...new Set(documents.map(({ content }) => content))];
    const [approvals, facts] = await Promise.all([
      this.records.approvalsOf(contents),
      this.records.factsOf(contents),
    ]);
    const reader = this.commits.reader();
    const record = async (document: TextDocument) => {
      const row = await history.settle(() =>
        bestApproval(history, approvals, document.key, document.content, 0),
      );
      const missing = await this.commits.missing(
        "main",
        history,
        compiled,
        document,
        row,
        facts,
        reader,
      );
      const { id: _, ...approval } = missing.approval ?? { id: 0 };
      await this.records.add(
        missing.approval === undefined ? [] : [approval as NewApproval],
        missing.facts.map(({ id: __, ...fact }) => fact),
        false,
      );
      return (missing.approval === undefined ? 0 : 1) + missing.facts.length;
    };
    let recorded = 0;
    let told = this.now().getTime();
    const failed: unknown[] = [];
    for (const document of documents) {
      if (this.stopped) return false;
      try {
        recorded += await record(document);
        const now = this.now().getTime();
        if (recorded > 0 && now - told >= TELL_AFTER_MS) {
          told = now;
          this.records.changed();
        }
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
      this.records.changed();
      this.log.info({ commit: head, recorded }, "document approvals recorded from commits");
    }
    return failed.length === 0;
  }

  /**
   * Finds in the history of `head` which lines its documents gave up before that was recorded: with 0.6.0, by a push nobody saw, or in an
   * adopted repository. Only for a text that names a step as gone although it does not describe it any more; each once.
   */
  private async sweepGivenUp(head: string): Promise<void> {
    const models = this.models();
    if ((await models.readDocuments(head)).length === 0) return;
    const compiled = await models.compiledAside(head);
    const history = await this.histories.aside(head);
    const documents = textDocuments(compiled.model);
    const records = await this.records.of([...new Set(documents.map(({ content }) => content))]);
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
      const rows = await this.givenUpIn(history, document, former);
      await this.records.add([], rows);
      // Only now: one that failed is looked up again the next time.
      this.examined.set(key, true);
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
  ): Promise<NewFact[]> {
    const rows: NewFact[] = [];
    const open = new Set(former);
    const changes = documentChanges(this.models(), history, placeOf(document), {
      reader: this.commits.reader(),
      limits: { commits: MAX_COMMITS },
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
}
