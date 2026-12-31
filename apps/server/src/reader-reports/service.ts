import { randomUUID } from "node:crypto";
import {
  type AnswerReaderReportRequest,
  type CreateReaderReportRequest,
  type OpenReaderReports,
  type OpenReaderReportsResponse,
  READER_REPORT_LIMITS,
  type ReaderReport,
  type ReaderReportHelp,
  type ReaderReportState,
  type ReportableRef,
  refKind,
  reportPlace,
  type SetReaderReportHelpRequest,
} from "@c4visual/api-contract";
import { compareStrings, isElementKey, type OrgKey, type RenamedKeys } from "@c4visual/model";
import { and, eq, inArray, isNotNull, lt, ne, type SQL, sql } from "drizzle-orm";
import { departmentsWithKeyUser } from "../auth/department-keyusers.ts";
import type { Principal, Transport } from "../auth/permissions.ts";
import { RateLimit } from "../auth/public-demo.ts";
import type { Database } from "../db/client.ts";
import { proposals, readerReportHelp, readerReports } from "../db/schema.ts";
import type { RefHistory } from "../documents/history.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { loadProposal, loadProposalByRef } from "../proposals/store.ts";
import { type AuditEvent, type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { valuesToStore } from "../write/seen.ts";
import { answeringDepartment, elementAt } from "./owner.ts";
import { Places } from "./places.ts";

// Reports of readers (ADR-0052): the one writer of `reader_reports`. **The name of who reported is stored nowhere.** `create` gets no user, only a key
// for the limit that never leaves the memory; it logs nothing, records no audit event and answers nothing. Never add a name, a time
// or a log line there: `test/reader-report-privacy.test.ts` lists what would give the name back.

type Row = typeof readerReports.$inferSelect;

/** An open report with the department its row names, also when that has no KeyUser. */
export interface WaitingReport {
  readonly report: ReaderReport;
  readonly owner: OrgKey | null;
}

/** What {@link ReaderReportService.waiting} knows. */
export interface WaitingReports {
  readonly reports: readonly WaitingReport[];
  /** The versions (refs) whose reports could not be placed just now: only those known before are told, where they stood then. */
  readonly unread: readonly string[];
}

export interface ReaderReportServiceDeps {
  readonly db: Database;
  readonly models: ModelService;
  readonly history: (head: string) => Promise<RefHistory>;
  readonly recordAudit: RecordAudit;
  readonly log: { error(object: object, message: string): void };
  /** A public demo neither shows nor takes reports. */
  readonly publicDemo: boolean;
  readonly now?: () => Date;
}

const HOUR_MS = 60 * 60_000;

/** The reports of a version that could not be read are looked up again after this time. */
const UNREAD_REST_MS = 5 * 60_000;

/** How often closed reports are deleted. */
export const READER_REPORT_UPKEEP_INTERVAL_MS = 24 * HOUR_MS;

const NO_HELP: ReaderReportHelp = { text: null, link: null };

function notFound(): ApiProblem {
  return new ApiProblem("not_found", "No such report");
}

export class ReaderReportService {
  private readonly deps: ReaderReportServiceDeps;
  private readonly db: Database;
  private readonly now: () => Date;
  private readonly places: Places;
  private readonly limit: RateLimit;
  /** What {@link waiting} told last, by version, and until when a version that could not be read is left alone. */
  private readonly told = new Map<string, { reports: WaitingReport[]; restsUntil?: number }>();

  constructor(deps: ReaderReportServiceDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.now = deps.now ?? (() => new Date());
    this.places = new Places({ models: deps.models, history: deps.history });
    this.limit = new RateLimit({
      limit: READER_REPORT_LIMITS.perHour,
      windowMs: HOUR_MS,
      now: () => this.now().getTime(),
    });
  }

  /** The day, `daysAgo` days before today (UTC): the only time that is ever stored. */
  private day(daysAgo = 0): string {
    return new Date(this.now().getTime() - daysAgo * 24 * HOUR_MS).toISOString().slice(0, 10);
  }

  // ---------------------------------------------------------------------------------- every reader

  /**
   * Stores a report. `limitKey` stands for the person in the limit, in memory only. The version must hold the commit that was
   * read, and the element or step must be in that commit: a page left open for a day still reports what it shows.
   */
  async create(
    limitKey: string,
    ref: ReportableRef,
    input: CreateReaderReportRequest,
  ): Promise<void> {
    if (this.deps.publicDemo) {
      throw new ApiProblem("forbidden", "A public demo takes no reports");
    }
    if (!this.limit.take(limitKey)) {
      // Without a time: the window began with somebody's first report, so the wait would tell everyone when that was.
      throw new ApiProblem("rate_limited", "Too many reports of one person; try again later");
    }
    const { models } = this.deps;
    const head = await models.resolve(ref);
    if (head === null) throw new ApiProblem("ref_not_found", `No version ${ref}`);
    if (input.commit !== head && !(await this.holds(head, input.commit))) {
      throw new ApiProblem("ref_changed", "The version does not hold the commit that was read");
    }
    const read = (await models.compiledCommit(input.commit)).model;
    const element = elementAt(read, input.element);
    const step =
      input.step === undefined || element?.kind !== "process"
        ? undefined
        : await this.places.stepOf(input.commit, element, input.step);
    if (element === undefined || (input.step !== undefined && step === undefined)) {
      throw new ApiProblem("element_not_found", "No such element or step in the version");
    }
    // One that is renamed at this very moment follows with the next upkeep.
    const now = (await models.compiledCommit(head)).model;
    const department = await this.asOnMain(
      answeringDepartment(elementAt(now, input.element) === undefined ? read : now, input.element),
    );
    await this.db.transaction(async (tx) => {
      // Two at once must not pass the limit together.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`c4v:reader-reports ${ref}`}, 0))`,
      );
      const open = await tx
        .select({ element: readerReports.elementKey, step: readerReports.step })
        .from(readerReports)
        .where(and(eq(readerReports.ref, ref), eq(readerReports.state, "open")));
      const here = open.filter(
        ({ element, step }) => element === input.element && step === (input.step ?? null),
      );
      for (const [limit, held, max] of [
        ["place", here.length, READER_REPORT_LIMITS.openPerPlace],
        ["version", open.length, READER_REPORT_LIMITS.openPerVersion],
      ] as const) {
        if (held >= max) {
          throw new ApiProblem("conflict", `The ${limit} holds the most open reports`, {
            limit,
            max,
          });
        }
      }
      await tx.insert(readerReports).values({
        id: randomUUID(),
        kind: input.kind,
        text: input.text,
        elementKey: input.element,
        step: input.step ?? null,
        readRef: ref,
        commit: input.commit,
        ref,
        department,
        day: this.day(),
      });
    });
  }

  private async holds(head: string, commit: string): Promise<boolean> {
    if ((await this.deps.models.resolve(commit)) === null) return false;
    return this.deps.models.isAncestor(commit, head);
  }

  /** The open reports of a version by place, without their texts, and the help of the dialog. */
  async open(ref: ReportableRef): Promise<OpenReaderReportsResponse> {
    if (this.deps.publicDemo) return { accepts: false, help: NO_HELP, open: [] };
    const head = await this.deps.models.resolve(ref);
    if (head === null) throw new ApiProblem("ref_not_found", `No version ${ref}`);
    await this.settle();
    const [help, rows] = await Promise.all([
      this.help(),
      this.db
        .select({
          element: readerReports.elementKey,
          step: readerReports.step,
          commit: readerReports.commit,
          count: sql<number>`count(*)::int`,
          latest: sql<string>`max(${readerReports.day})::text`,
        })
        .from(readerReports)
        .where(and(eq(readerReports.ref, ref), eq(readerReports.state, "open")))
        .groupBy(readerReports.elementKey, readerReports.step, readerReports.commit),
    ]);
    const open = new Map<string, OpenReaderReports>();
    for (const { count, latest, ...read } of rows) {
      const place = await this.places.standingAt(head, read);
      if (place.gone === "element") continue;
      // What was said about a step that is gone warns at its process.
      const step = place.gone === "step" ? undefined : (read.step ?? undefined);
      const at = { element: place.element, ...(step === undefined ? {} : { step }) };
      const known = open.get(reportPlace(at));
      open.set(reportPlace(at), {
        ...at,
        count: Number(count) + (known?.count ?? 0),
        latest: known !== undefined && known.latest > latest ? known.latest : latest,
      });
    }
    return {
      accepts: true,
      help,
      open: [...open.values()].sort((a, b) => compareStrings(reportPlace(a), reportPlace(b))),
    };
  }

  // -------------------------------------------------------------------------- who answers for them

  /** Which reports `principal` may read, change and delete: Experts and admins all, KeyUsers their departments'. */
  private readable(principal: Principal): SQL | undefined {
    if (principal.role === "expert" || principal.role === "admin") return undefined;
    if (principal.role !== "keyuser" || principal.departments.length === 0) return sql`false`;
    return inArray(
      readerReports.department,
      principal.departments.map((id) => `org:${id}`),
    );
  }

  async list(principal: Principal, ref: ReportableRef | undefined): Promise<ReaderReport[]> {
    if (this.deps.publicDemo) return [];
    await this.settle();
    const rows = await this.db
      .select()
      .from(readerReports)
      .where(
        and(this.readable(principal), ref === undefined ? undefined : eq(readerReports.ref, ref)),
      );
    return (await this.tell(rows)).map(({ report }) => report);
  }

  /**
   * Every open report, for the list of what waits (`waiting/service.ts`), which gives each only to those who may read it. A version that
   * cannot be read costs the others nothing: its open reports are told as they were last, and it is named, since others may be missing.
   */
  async waiting(): Promise<WaitingReports> {
    if (this.deps.publicDemo) return { reports: [], unread: [] };
    await this.settle();
    const rows = await this.db
      .select()
      .from(readerReports)
      .where(eq(readerReports.state, "open"))
      .orderBy(readerReports.ref, readerReports.commit);
    // By version: the places of one are found with one model.
    const versions = Map.groupBy(rows, ({ ref }) => ref);
    for (const ref of this.told.keys()) if (!versions.has(ref)) this.told.delete(ref);
    const found: WaitingReport[] = [];
    const unread: string[] = [];
    for (const [ref, open] of versions) {
      const before = this.told.get(ref);
      if ((before?.restsUntil ?? 0) <= this.now().getTime()) {
        try {
          const reports = await this.tell(open);
          this.told.set(ref, { reports });
          found.push(...reports);
          continue;
        } catch (error) {
          this.deps.log.error(
            { err: error, ref },
            "open reader reports of a version not looked up",
          );
          const restsUntil = this.now().getTime() + UNREAD_REST_MS;
          this.told.set(ref, { reports: before?.reports ?? [], restsUntil });
        }
      }
      unread.push(ref);
      const ids = new Set(open.map(({ id }) => id));
      found.push(...(before?.reports ?? []).filter(({ report }) => ids.has(report.id)));
    }
    return { reports: found.sort(newestFirst), unread };
  }

  /** What is told about `rows`, the newest day first. */
  private async tell(rows: readonly Row[]): Promise<WaitingReport[]> {
    if (rows.length === 0) return [];
    const [staffed, heads] = await Promise.all([
      departmentsWithKeyUser(this.db),
      this.headsOf(rows),
    ]);
    const answers = await this.answersOf(rows, heads);
    const reports: WaitingReport[] = [];
    for (const row of rows) {
      const head = heads.get(row.ref) ?? row.commit;
      const { stepName, ...place } = await this.places.at(head, {
        ...row,
        element: row.elementKey,
      });
      const answering = row.department?.slice("org:".length);
      const report: ReaderReport = {
        id: row.id,
        kind: row.kind,
        state: row.state,
        text: row.text,
        ref: row.ref,
        ...place,
        ...(row.step === null ? {} : { step: row.step }),
        stepName,
        read: { ref: row.readRef, commit: row.commit },
        day: row.day,
        department:
          answering !== undefined && staffed.has(answering) ? (row.department as OrgKey) : null,
        answer: answers.get(row.id) ?? null,
      };
      reports.push({ report, owner: row.department as OrgKey | null });
    }
    return reports.sort(newestFirst);
  }

  private async headsOf(rows: readonly Row[]): Promise<ReadonlyMap<string, string | null>> {
    const refs = [...new Set(rows.map(({ ref }) => ref))];
    return new Map(
      await Promise.all(
        refs.map(async (ref) => [ref, await this.deps.models.resolve(ref)] as const),
      ),
    );
  }

  /**
   * What was made from the reports. No answer any more: a proposal that was declined or withdrawn, and a change that the version the
   * report belongs to now does not contain, such as one of a scenario that was given up.
   */
  private async answersOf(
    rows: readonly Row[],
    heads: ReadonlyMap<string, string | null>,
  ): Promise<ReadonlyMap<string, NonNullable<ReaderReport["answer"]>>> {
    const numbers = rows.flatMap(({ proposal }) => proposal ?? []);
    const known =
      numbers.length === 0
        ? []
        : await this.db
            .select({
              number: proposals.number,
              status: proposals.status,
              commit: proposals.mergeCommit,
            })
            .from(proposals)
            .where(inArray(proposals.number, [...new Set(numbers)]));
    const made = new Map(known.map((proposal) => [proposal.number, proposal]));
    const isIn = async (ref: string, commit: string | null): Promise<boolean> => {
      const head = heads.get(ref) ?? null;
      return head !== null && commit !== null && (await this.deps.history(head)).contains(commit);
    };
    const answers = new Map<string, NonNullable<ReaderReport["answer"]>>();
    for (const { id, ref, proposal, answerCommit } of rows) {
      if (answerCommit !== null) {
        if (await isIn(ref, answerCommit)) answers.set(id, { commit: answerCommit, merged: true });
      } else if (proposal !== null) {
        const { status, commit = null } = made.get(proposal) ?? {};
        if (status === "open") answers.set(id, { proposal, merged: false });
        else if (status === "merged" && (await isIn(ref, commit)))
          answers.set(id, { proposal, merged: true });
      }
    }
    return answers;
  }

  /** Changes a report the caller may read; `not_found` for every other one, whether it exists or not. */
  private async change(
    principal: Principal,
    id: string,
    values: Partial<typeof readerReports.$inferInsert>,
  ): Promise<void> {
    const changed = await this.db
      .update(readerReports)
      .set(values)
      .where(and(eq(readerReports.id, id), this.readable(principal)))
      .returning({ id: readerReports.id });
    if (changed.length === 0) throw notFound();
  }

  async setState(principal: Principal, id: string, state: ReaderReportState): Promise<void> {
    await this.change(principal, id, {
      state,
      closedOn: state === "open" ? null : this.day(),
    });
  }

  async pass(principal: Principal, id: string, department: OrgKey | null): Promise<void> {
    await this.requireReadable(principal, id);
    if (department !== null) {
      const main = await this.deps.models.getCompiled("main");
      if (main === null || elementAt(main.result.model, department)?.kind !== "department") {
        throw new ApiProblem("element_not_found", `No department ${department} on main`);
      }
    }
    await this.change(principal, id, { department });
  }

  async answer(principal: Principal, id: string, made: AnswerReaderReportRequest): Promise<void> {
    await this.requireReadable(principal, id);
    if ("proposal" in made) {
      if ((await loadProposal(this.db, made.proposal)) === null) {
        throw new ApiProblem("proposal_not_found", `No proposal ${made.proposal}`);
      }
      await this.change(principal, id, { proposal: made.proposal, answerCommit: null });
      return;
    }
    if ((await this.deps.models.resolve(made.commit)) === null) {
      throw new ApiProblem("ref_not_found", `No commit ${made.commit}`);
    }
    await this.change(principal, id, { proposal: null, answerCommit: made.commit });
  }

  private async requireReadable(principal: Principal, id: string): Promise<void> {
    const [row] = await this.db
      .select({ id: readerReports.id })
      .from(readerReports)
      .where(and(eq(readerReports.id, id), this.readable(principal)));
    if (row === undefined) throw notFound();
  }

  /** Deletes a report for good; the audit log keeps who did it and which place it was about, never the text. */
  async delete(principal: Principal, transport: Transport, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [row] = await tx
        .delete(readerReports)
        .where(and(eq(readerReports.id, id), this.readable(principal)))
        .returning();
      if (row === undefined) throw notFound();
      await recordAuditSafely(
        (event) => this.deps.recordAudit(event, tx),
        {
          type: "reader-report-delete",
          actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
          report: row.id,
          element: row.elementKey,
          step: row.step,
          state: row.state,
        },
        this.deps.log,
        { report: row.id },
      );
    });
  }

  // -------------------------------------------------------------------------------------- the help

  async help(): Promise<ReaderReportHelp> {
    const [row] = await this.db
      .select({ text: readerReportHelp.text, link: readerReportHelp.link })
      .from(readerReportHelp);
    return row ?? NO_HELP;
  }

  async setHelp(
    principal: Principal,
    transport: Transport,
    { seen, ...said }: SetReaderReportHelpRequest,
  ): Promise<ReaderReportHelp> {
    return this.db.transaction(async (tx) => {
      // The row first, so that two who say it for the first time wait for each other as well.
      await tx
        .insert(readerReportHelp)
        .values({ id: 1, ...NO_HELP })
        .onConflictDoNothing();
      const [now] = await tx
        .select({ text: readerReportHelp.text, link: readerReportHelp.link })
        .from(readerReportHelp)
        .for("update");
      const help = valuesToStore(now ?? NO_HELP, seen, said, [["text", "link"]]);
      await tx.update(readerReportHelp).set(help);
      await recordAuditSafely(
        (event) => this.deps.recordAudit(event, tx),
        {
          type: "reader-report-help",
          actor: { userId: principal.userId, tokenId: principal.tokenId, transport },
        },
        this.deps.log,
        {},
      );
      return help;
    });
  }

  // ----------------------------------------------------------------------- when a version has ended

  /**
   * Moves the reports of versions that have ended (ADR-0052 §5): a closed proposal's to its target, a scenario's to `main` once it is
   * archived or merged. Read from the state of both, before every answer, so nothing depends on having heard of the end.
   */
  async settle(): Promise<void> {
    // A proposal's target may be a scenario that has ended as well.
    for (let round = 0; round < 3; round++) {
      const refs = await this.db
        .selectDistinct({ ref: readerReports.ref })
        .from(readerReports)
        .where(ne(readerReports.ref, "main"));
      let moved = false;
      for (const { ref } of refs) moved = (await this.settleRef(ref)) || moved;
      if (!moved) return;
    }
  }

  private async settleRef(ref: string): Promise<boolean> {
    const move = async (to: string, where?: SQL) => {
      const rows = await this.db
        .update(readerReports)
        .set({ ref: to })
        .where(and(eq(readerReports.ref, ref), where))
        .returning();
      await this.keepDepartments(to, rows);
      return rows.length > 0;
    };
    if (refKind(ref) === "proposal") {
      const proposal = await loadProposalByRef(this.db, ref);
      return proposal?.status === "open" ? false : move(proposal?.targetRef ?? "main");
    }
    const here = await this.deps.models.resolve(ref);
    if (here === null) return move("main");
    const proposed = await this.db
      .select({ head: proposals.sourceHead })
      .from(proposals)
      .where(
        and(
          eq(proposals.sourceRef, ref),
          eq(proposals.status, "merged"),
          eq(proposals.targetRef, "main"),
        ),
      );
    const main = proposed.length === 0 ? null : await this.deps.models.resolve("main");
    if (main === null) return false;
    // An earlier scenario of the same name may have been merged: what went live is this one's only on its own line, and an
    // update from `main`, which brings the earlier one's commits, does not put them there.
    const own = await this.deps.history(here);
    const merged = proposed.filter(({ head }) => head !== null && own.indexOf(head) !== undefined);
    if (merged.length === 0) return false;
    // The scenario goes on after its go-live: only what was read up to then is main's now.
    const history = await this.deps.history(main);
    const read = await this.db
      .selectDistinct({ commit: readerReports.commit })
      .from(readerReports)
      .where(eq(readerReports.ref, ref));
    const live = read.filter(({ commit }) =>
      merged.some(({ head }) => head !== null && history.reaches(head, commit)),
    );
    if (live.length === 0) return false;
    return move(
      "main",
      inArray(
        readerReports.commit,
        live.map(({ commit }) => commit),
      ),
    );
  }

  /**
   * A department that was renamed only in the version that ended is none on `main`: where its reports went, the element tells who answers.
   */
  private async keepDepartments(ref: string, rows: readonly Row[]): Promise<void> {
    if (rows.every(({ department }) => department === null)) return;
    const now = await this.deps.models.getCompiled(ref);
    if (now === null) return;
    const { model } = now.result;
    for (const row of rows) {
      if (row.department === null || (await this.asOnMain(row.department, null)) !== null) continue;
      const place = await this.places.standingAt(now.commit, { ...row, element: row.elementKey });
      if (place.gone === "element") continue;
      await this.db
        .update(readerReports)
        .set({ department: await this.asOnMain(answeringDepartment(model, place.element)) })
        .where(eq(readerReports.id, row.id));
    }
  }

  /**
   * The department by the name it has on `main`, which the roles of the KeyUsers use: a scenario may still have an older one. `otherwise`, by default
   * the name itself, when `main` has none.
   */
  private async asOnMain<T extends string | null>(
    department: T,
    otherwise: T | null = department,
  ): Promise<string | null> {
    if (department === null) return null;
    const main = await this.deps.models.getCompiled("main");
    if (main === null) return otherwise;
    const isDepartment = (key: string) => elementAt(main.result.model, key)?.kind === "department";
    if (isDepartment(department)) return department;
    const history = await this.deps.history(main.commit);
    const names = await history.settle(() => history.keysSince(department));
    return [...names].find(isDepartment) ?? otherwise;
  }

  /**
   * Places told before are told anew ({@link Places.forget}). A deleted branch settles its reports at once: a scenario of the same
   * name may follow. Never fails the write.
   */
  async refUpdated(event: AuditEvent): Promise<void> {
    if (event.type !== "ref-update") return;
    this.places.forget();
    if (event.new !== null) return;
    try {
      await this.settle();
    } catch (error) {
      this.deps.log.error({ err: error, ref: event.ref }, "reader reports not moved");
    }
  }

  /** The department of a report follows its rename on `main` (`ModelService.onKeysRenamedOnMain`). */
  async followRenames(renamed: { readonly renamedKeys: RenamedKeys }): Promise<void> {
    const pairs = Object.entries(renamed.renamedKeys).filter(([from]) => isElementKey(from, "org"));
    if (pairs.length === 0) return;
    const cases = sql.join(
      pairs.map(([from, to]) => sql`when ${from} then ${to}`),
      sql` `,
    );
    // One statement, so a chain `a → b`, `b → c` moves nothing twice.
    await this.db
      .update(readerReports)
      .set({ department: sql`case ${readerReports.department} ${cases} end` })
      .where(
        inArray(
          readerReports.department,
          pairs.map(([from]) => from),
        ),
      );
  }

  // ---------------------------------------------------------------------------------------- upkeep

  /** Once a day: deletes what was closed {@link READER_REPORT_LIMITS}.keptDays ago; answers how many. */
  async upkeep(): Promise<number> {
    // First: nothing else may keep a closed report longer than ADR-0052 promises.
    const deleted = await this.db
      .delete(readerReports)
      .where(lt(readerReports.closedOn, this.day(READER_REPORT_LIMITS.keptDays)))
      .returning({ id: readerReports.id });
    await this.followMissedDepartments();
    return deleted.length;
  }

  /** The reports of a department that `main` does not have follow the renames the app recorded: one came while it was renamed. */
  private async followMissedDepartments(): Promise<void> {
    const known = await this.db
      .selectDistinct({ department: readerReports.department })
      .from(readerReports)
      .where(isNotNull(readerReports.department));
    for (const { department } of known) {
      const now = await this.asOnMain(department);
      if (department === null || now === department) continue;
      await this.db
        .update(readerReports)
        .set({ department: now })
        .where(eq(readerReports.department, department));
    }
  }
}

/** The newest day first. The random ids then: any other order would tell which came first. */
const newestFirst = ({ report: a }: WaitingReport, { report: b }: WaitingReport) =>
  compareStrings(b.day, a.day) || compareStrings(a.id, b.id);

/** The audit port, telling the reports about every ref update, after the event is recorded. */
export function settledAudit(
  recordAudit: RecordAudit,
  reports: () => Pick<ReaderReportService, "refUpdated">,
): RecordAudit {
  return async (event, tx) => {
    await recordAudit(event, tx);
    if (event.type === "ref-update") await reports().refUpdated(event);
  };
}
