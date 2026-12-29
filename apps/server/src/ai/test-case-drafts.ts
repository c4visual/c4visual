// „Testfälle entwerfen“ (#578, ADR-0013): what the rule leaves open and what a call would send, for one process of `main` or a
// scenario, and the call itself, as a row of `document_drafts` with the use `test_cases`. The answer is data for the person to
// pick from, and gone after 24 hours at the latest; nothing here writes to git or makes a proposal.

import {
  type AiSettings,
  DOCUMENT_DRAFT_LIMITS,
  sentDocuments,
  type TestCaseDraft,
  type TestCaseDraftBasis,
  type TestCaseDraftResult,
} from "@c4visual/api-contract";
import { type TestCaseContext, testCaseContext, testCaseDocuments } from "@c4visual/context-pack";
import type { Locale } from "@c4visual/i18n";
import {
  type DocumentKey,
  documentFolder,
  type ProcessBranches,
  type ProcessKey,
  sequenceOf,
  testCaseCoverage,
} from "@c4visual/model";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import type { Principal } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { documentDrafts } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import { authorize } from "../proposals/core.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import { blockedBudget } from "./budget-state.ts";
import { DRAFT_LIFETIME_MS } from "./document-draft.ts";
import {
  DRAFTS_LOCK,
  type DraftRow,
  type DraftRuns,
  draftFull,
  draftRunning,
} from "./draft-runs.ts";
import { aiUses, readAiSettings } from "./settings.ts";
import { checkTestCases, testCaseDraftRequest } from "./test-case-draft.ts";

export interface TestCaseDraftServiceDeps {
  readonly db: Database;
  readonly models: Pick<ModelService, "getCompiled" | "readFile" | "diagramBranches">;
  readonly runs: DraftRuns;
  readonly keyConfigured: boolean;
  readonly recordAudit: RecordAudit;
  readonly log: { error(object: object, message: string): void };
  readonly defaultModel?: string;
  readonly limits?: { readonly open: number };
  readonly now?: () => Date;
}

/** Which process, in which version and language. */
export interface TestCaseDraftPlace {
  readonly ref: string;
  readonly process: ProcessKey;
  readonly locale: Locale;
}

/** The rows of `document_drafts` that are test cases: the table's types hold both uses. */
type TestCaseRow = DraftRow & {
  readonly subject: { readonly process: ProcessKey };
  readonly result: TestCaseDraftResult | null;
};

const isAt = (row: TestCaseRow, { ref, process }: Pick<TestCaseDraftPlace, "ref" | "process">) =>
  row.ref === ref && row.subject.process === process;

const notFound = () => new ApiProblem("document_draft_not_found", "No such draft");

export class TestCaseDraftService {
  private readonly deps: TestCaseDraftServiceDeps;
  private readonly db: Database;

  constructor(deps: TestCaseDraftServiceDeps) {
    this.deps = deps;
    this.db = deps.db;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  /** What is open, what a call would send now, and the person's draft of this process. Sends nothing. */
  async basis(person: Principal, place: TestCaseDraftPlace): Promise<TestCaseDraftBasis> {
    const settings = await this.settings();
    const { basis } = await this.read(person, place);
    // One that was made but not set running (the server stopped in between) says nothing.
    let all = await this.ofPerson(person);
    if (await this.deps.runs.endLost(all)) all = await this.ofPerson(person);
    const rows = all.filter(({ state }) => state !== "open");
    const own = rows.find((row) => isAt(row, place));
    return {
      ...basis,
      blocked: await blockedBudget(this.db, settings, "draft", this.now()),
      draft: own === undefined ? null : draftOf(own),
      others: rows
        .filter((row) => !isAt(row, place))
        .map(({ id, ref, subject }) => ({
          id,
          ref: ref as TestCaseDraft["ref"],
          process: subject.process,
        })),
    };
  }

  /**
   * Checks everything that can be checked here, then asks the provider in the background. `commit` is the version whose
   * documents the person was shown: when it has moved on, nothing is sent, because the notice named other texts. One that
   * failed gives way to the new one; proposals that are there have cost tokens and stay until the person discards them.
   *
   * @throws ApiProblem `ref_changed`, `ai_budget_exhausted`, `conflict` while one is being made or proposals wait,
   *   `document_draft_full`, `invalid_edit` for a process without steps
   */
  async start(
    person: Principal,
    {
      commit,
      named,
      ...place
    }: TestCaseDraftPlace & {
      readonly commit: string;
      readonly named?: readonly DocumentKey[] | undefined;
    },
  ): Promise<TestCaseDraft> {
    const settings = await this.settings();
    const { basis, context } = await this.read(person, place, named === undefined);
    if (basis.commit !== commit)
      throw new ApiProblem("ref_changed", "The version changed since the notice was shown", {
        expected: commit,
        actual: basis.commit,
      });
    // An upgrade can change what is sent of the same version: what the person did not read about stays here.
    const sent = sentDocuments(basis.documents).sent.map(({ key }) => key);
    if (named !== undefined && [...named].sort().join() !== sent.sort().join())
      throw new ApiProblem("ref_changed", "The notice named other documents", {
        expected: commit,
        actual: basis.commit,
      });
    if (basis.steps.length === 0)
      throw new ApiProblem("invalid_edit", "A process without steps has nothing to test");
    // The count request sends the content too, so what cannot fit in any case is refused before it.
    const blocked = await blockedBudget(this.db, settings, "draft", this.now());
    if (blocked !== null)
      throw new ApiProblem("ai_budget_exhausted", "A token limit refuses the draft", {
        scope: blocked,
      });
    const row = await this.create(person, place);
    let started: DraftRow;
    try {
      started = await this.deps.runs.begin(row, {});
    } catch (error) {
      await this.db.delete(documentDrafts).where(eq(documentDrafts.id, row.id));
      throw error;
    }
    // At once: a draft that is discarded right after its start has a call to end.
    this.deps.runs.run(row.id, {
      sendsFiles: false,
      request: async () => testCaseDraftRequest(settings, context),
      parse: (answer): TestCaseDraftResult | undefined => {
        const cases = checkTestCases(answer, context);
        return cases === undefined ? undefined : { ...basis, cases: [...cases] };
      },
    });
    await recordAuditSafely(
      this.deps.recordAudit,
      {
        type: "document-draft",
        actor: { userId: person.userId, tokenId: null, transport: "rest" },
        element: place.process,
        step: null,
        ref: place.ref,
        commit,
      },
      this.deps.log,
    );
    return draftOf(started as TestCaseRow);
  }

  async get(person: Principal, id: string): Promise<TestCaseDraft> {
    return draftOf(await this.find(person, id));
  }

  /** Deletes the draft and ends its call. */
  async discard(person: Principal, id: string): Promise<void> {
    await this.find(person, id);
    await this.db.delete(documentDrafts).where(eq(documentDrafts.id, id));
    this.deps.runs.stop(id);
  }

  private create(
    person: Principal,
    { ref, process }: Pick<TestCaseDraftPlace, "ref" | "process">,
  ): Promise<DraftRow> {
    const max = this.deps.limits?.open ?? DOCUMENT_DRAFT_LIMITS.open;
    const createdAt = this.now();
    return this.db.transaction(async (tx) => {
      await tx.execute(DRAFTS_LOCK);
      const rows = await this.ofPerson(person, tx);
      const former = rows.filter((row) => isAt(row, { ref, process }));
      if (former.some(({ state }) => state === "running")) throw draftRunning();
      if (former.some(({ state }) => state === "ready"))
        throw new ApiProblem("conflict", "Proposals for this process wait already");
      if (rows.length - former.length >= max) throw draftFull("open", max);
      if (former.length > 0)
        await tx.delete(documentDrafts).where(
          inArray(
            documentDrafts.id,
            former.map(({ id }) => id),
          ),
        );
      const [created] = await tx
        .insert(documentDrafts)
        .values({
          createdBy: person.userId,
          createdAt,
          expiresAt: new Date(createdAt.getTime() + DRAFT_LIFETIME_MS),
          use: "test_cases",
          ref,
          subject: { process },
        })
        .returning();
      if (created === undefined) throw new Error("the draft was not created");
      return created;
    });
  }

  /** The person's drafts of test cases, the newest first. */
  private async ofPerson(person: Principal, db: Database = this.db): Promise<TestCaseRow[]> {
    return (await db
      .select()
      .from(documentDrafts)
      .where(
        and(
          eq(documentDrafts.createdBy, person.userId),
          eq(documentDrafts.use, "test_cases"),
          gt(documentDrafts.expiresAt, this.now()),
        ),
      )
      .orderBy(desc(documentDrafts.createdAt), desc(documentDrafts.id))) as TestCaseRow[];
  }

  /** The person's own draft; for everyone else, admins included, there is none. */
  private async find(person: Principal, id: string): Promise<TestCaseRow> {
    const read = () =>
      this.db
        .select()
        .from(documentDrafts)
        .where(
          and(
            eq(documentDrafts.id, id),
            eq(documentDrafts.createdBy, person.userId),
            eq(documentDrafts.use, "test_cases"),
            gt(documentDrafts.expiresAt, this.now()),
          ),
        );
    let [row] = await read();
    if (row !== undefined && (await this.deps.runs.endLost([row]))) [row] = await read();
    if (row === undefined) throw notFound();
    return row as TestCaseRow;
  }

  /** The settings while drafts are offered. */
  private async settings(): Promise<AiSettings> {
    const settings = await readAiSettings(this.db, this.deps.defaultModel);
    if (!aiUses(settings, this.deps.keyConfigured).documentDrafts)
      throw new ApiProblem("ai_unavailable", "Drafts are switched off or have no key", {
        availability:
          settings.enabled && settings.documentDraftsEnabled ? "missing_key" : "disabled",
      });
    return settings;
  }

  private async read(
    person: Principal,
    { ref, process, locale }: TestCaseDraftPlace,
    ownOnly = false,
  ): Promise<{
    readonly basis: Omit<TestCaseDraftResult, "cases">;
    readonly context: TestCaseContext;
  }> {
    const { models } = this.deps;
    const compiled = await models.getCompiled(ref);
    if (compiled === null) throw new ApiProblem("ref_not_found", `No ref ${ref}`);
    const { commit, result } = compiled;
    const { model } = result;
    const element = Object.hasOwn(model.elements, process) ? model.elements[process] : undefined;
    if (element?.kind !== "process")
      throw new ApiProblem("element_not_found", `No process ${process} at ${ref}`);
    // Whoever may write a document of the department, and nobody else, spends its tokens.
    authorize(person, {
      action: "propose",
      target: ref,
      paths: [`${documentFolder({ department: element.department })}draft.md`],
      transport: "rest",
    });

    const branches = await this.branches(commit, element.bpmnFile);
    const texts: Partial<Record<DocumentKey, string>> = {};
    for (const { key } of testCaseDocuments(model, process)) {
      const document = model.elements[key];
      // Without a content id there is no text to read: a `url`, a missing or an unreadable file.
      if (document?.file === undefined || document.content === undefined) continue;
      const text = await models.readFile(commit, document.file);
      if (text !== null) texts[key] = text;
    }
    const given = branches === undefined ? {} : { branches };
    const context = testCaseContext(result, process, { locale, texts, ownOnly, ...given });
    if (context === undefined)
      throw new ApiProblem("element_not_found", `No process ${process} at ${ref}`);
    const sequence = sequenceOf(result, process);
    const coverage = testCaseCoverage(model, element, {
      ...given,
      ...(sequence === undefined ? {} : { sequence }),
    });
    return {
      context,
      basis: {
        commit,
        steps: context.process.steps.map(({ id, name }) => ({ id, name })),
        coverage: {
          ...coverage,
          untested: [...coverage.untested],
          wholeProcess: [...coverage.wholeProcess],
          branches: [...coverage.branches],
          uncheckedBranches: [...coverage.uncheckedBranches],
        },
        documents: context.documents.map(({ key, name, source, calledProcesses, missing }) => ({
          key,
          name,
          source,
          ...(calledProcesses === undefined
            ? {}
            : {
                calledProcesses: calledProcesses.map(
                  (called) => model.elements[called]?.name ?? called,
                ),
              }),
          ...(missing === undefined ? {} : { missing }),
        })),
      },
    };
  }

  private async branches(
    commit: string,
    file: string | undefined,
  ): Promise<ProcessBranches | undefined> {
    if (file === undefined) return undefined;
    const xml = await this.deps.models.readFile(commit, file);
    return xml === null ? undefined : ((await this.deps.models.diagramBranches(xml)) ?? undefined);
  }
}

const draftOf = ({
  id,
  ref,
  subject,
  state,
  createdAt,
  expiresAt,
  failure,
  result,
}: TestCaseRow): TestCaseDraft => ({
  id,
  ref: ref as TestCaseDraft["ref"],
  process: subject.process,
  state: state === "open" ? "running" : state,
  createdAt: createdAt.toISOString(),
  expiresAt: expiresAt.toISOString(),
  failure,
  result,
});
