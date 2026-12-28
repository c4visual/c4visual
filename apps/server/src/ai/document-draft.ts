// Drafts of documents (#577): a person uploads files and gets one text, or a revision of the one that is there, which
// opens unsaved in the editor. Working data of that person in PostgreSQL, gone after 24 hours at the latest. One provider
// call without tools per start, on the ledger as `draft`; it runs on while the person waits or leaves the page.

import { randomUUID } from "node:crypto";
import {
  type AiSettings,
  type CreateDocumentDraftRequest,
  DOCUMENT_DRAFT_LIMITS,
  type DocumentDraft,
  type DocumentDraftFailure,
  type DocumentDraftFile,
  type DocumentDraftFullDetails,
  type DocumentDraftSubject,
  type DocumentDraftSummary,
  type DocumentDraftsResponse,
  type InvalidDraftFileDetails,
  type PayloadTooLargeDetails,
  type StartDocumentDraftRequest,
  type WordLost,
} from "@c4visual/api-contract";
import { documentDraftContext } from "@c4visual/context-pack";
import { WordFileError, wordReadLimits } from "@c4visual/import";
import {
  contentIdOf,
  type DocumentKey,
  type DocumentKind,
  type DocumentTarget,
  describedTarget,
  documentFolder,
  MAX_DOCUMENT_BYTES,
  type ModelDocument,
  type OrgKey,
  picturesOf,
  storedText,
} from "@c4visual/model";
import { and, asc, desc, eq, inArray, lte, notInArray, sql } from "drizzle-orm";
import { authorizeChange, type Principal } from "../auth/permissions.ts";
import type { PicturesConfig, UploadConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import {
  documentAiTexts,
  documentDraftFiles,
  documentDraftPictures,
  documentDrafts,
} from "../db/schema.ts";
import type { DocumentApprovals } from "../documents/approvals.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { PictureService } from "../pictures/service.ts";
import { type RecordAudit, recordAuditSafely } from "../write/audit.ts";
import type { ReadWordFunction } from "../write/import-reader.ts";
import { runBudgetedCall } from "./budget.ts";
import type { FrozenBudgetRequest } from "./budget-request.ts";
import { blockedBudget } from "./budget-state.ts";
import {
  type DraftRequestInput,
  documentDraftRequest,
  documentDraftResult,
} from "./document-draft-request.ts";
import { type DraftFileContent, draftFileContent, InvalidDraftFile } from "./draft-files.ts";
import {
  type InterviewAnthropic,
  InterviewAnthropicError,
  type InterviewAnthropicProblem,
  type InterviewAnthropicResult,
  isProviderFailure,
} from "./interview-anthropic.ts";
import type { AiProviderStatus } from "./provider-status.ts";
import { aiUses, readAiSettings } from "./settings.ts";

/** One call may take this long: many pages are read and a whole text is written. */
export const DOCUMENT_DRAFT_TIMEOUT_MS = 300_000;

const HOUR_MS = 60 * 60_000;
/** How often drafts whose time is over are deleted. */
export const DOCUMENT_DRAFT_PRUNE_INTERVAL_MS = HOUR_MS / 2;
/** An hour less than promised, so that the next prune is still within the promise. */
const LIFETIME_MS = (DOCUMENT_DRAFT_LIMITS.hours - 1) * HOUR_MS;

/** `DOCUMENT_DRAFT_LIMITS`, which tests make small. */
export type DocumentDraftLimits = Readonly<
  Record<"files" | "sentBytes" | "pictures" | "open" | "totalBytes", number>
>;

export interface DocumentDraftServiceDeps {
  readonly db: Database;
  readonly models: ModelService;
  readonly approvals: Pick<DocumentApprovals, "approvalAt">;
  readonly pictures: Pick<PictureService, "addCleaned">;
  readonly readWord: ReadWordFunction;
  readonly uploads: UploadConfig;
  readonly pictureLimits: Pick<PicturesConfig, "maxBytes">;
  /** The provider client of the configured key; `null` without a key. */
  readonly anthropic: InterviewAnthropic | null;
  readonly recordAudit: RecordAudit;
  readonly log: {
    error(object: object, message: string): void;
    info(object: object, message: string): void;
  };
  readonly defaultModel?: string;
  readonly providerStatus?: AiProviderStatus;
  /** Aborted when the server closes: a running call stops. */
  readonly signal: AbortSignal;
  readonly limits?: DocumentDraftLimits;
  readonly now?: () => Date;
}

type DraftRow = typeof documentDrafts.$inferSelect;
type FileRow = Pick<
  typeof documentDraftFiles.$inferSelect,
  "id" | "name" | "type" | "bytes" | "markdown" | "lost"
>;
type PictureRow = Pick<
  typeof documentDraftPictures.$inferSelect,
  "hash" | "type" | "width" | "height" | "bytes"
>;
type Failure = DocumentDraftFailure;

/** Taken by every file that is stored, before the row of its draft, so that the total holds with files sent at once. */
const TOTAL_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('c4v:document-drafts', 0))`;

const notFound = () => new ApiProblem("document_draft_not_found", "No such draft");
const running = () => new ApiProblem("conflict", "The draft is being made");
const full = (limit: DocumentDraftFullDetails["limit"], max: number) =>
  new ApiProblem("document_draft_full", `The drafts take no more: ${limit}`, {
    limit,
    max,
  } satisfies DocumentDraftFullDetails);

const pictureColumns = {
  hash: documentDraftPictures.hash,
  type: documentDraftPictures.type,
  width: documentDraftPictures.width,
  height: documentDraftPictures.height,
  bytes: documentDraftPictures.bytes,
};
const fileColumns = {
  id: documentDraftFiles.id,
  name: documentDraftFiles.name,
  type: documentDraftFiles.type,
  bytes: documentDraftFiles.bytes,
  markdown: documentDraftFiles.markdown,
  lost: documentDraftFiles.lost,
};

/** What the subject of a draft is on a version. */
interface Place {
  readonly department: OrgKey | undefined;
  readonly describes: readonly DocumentTarget[];
  readonly kind: DocumentKind;
  readonly document: ModelDocument | undefined;
}

export class DocumentDraftService {
  private readonly deps: DocumentDraftServiceDeps;
  private readonly db: Database;
  private readonly limits: DocumentDraftLimits;
  /** The calls of this process, by draft: a discarded draft ends its own. */
  private readonly calls = new Map<
    string,
    { readonly abort: AbortController; done: Promise<void> }
  >();

  constructor(deps: DocumentDraftServiceDeps) {
    this.deps = deps;
    this.db = deps.db;
    this.limits = deps.limits ?? DOCUMENT_DRAFT_LIMITS;
  }

  private now(): Date {
    return this.deps.now?.() ?? new Date();
  }

  // ------------------------------------------------------------------------------------ drafts

  async list(person: Principal): Promise<DocumentDraftsResponse> {
    const settings = await readAiSettings(this.db, this.deps.defaultModel);
    const rows = await this.db
      .select()
      .from(documentDrafts)
      .where(eq(documentDrafts.createdBy, person.userId))
      .orderBy(desc(documentDrafts.createdAt), desc(documentDrafts.id));
    const now = this.now();
    return {
      drafts: rows.filter(({ expiresAt }) => expiresAt > now).map(summaryOf),
      blocked: await blockedBudget(this.db, settings, "draft", now),
      maxWordBytes: this.deps.uploads.maxBytes,
    };
  }

  /** Opens a draft where the person may write the document. */
  async create(
    person: Principal,
    { ref, subject }: CreateDocumentDraftRequest,
  ): Promise<DocumentDraft> {
    await this.requireAvailable();
    const compiled = await this.compiled(ref);
    this.requireAllowed(person, ref, placeOf(compiled.result.model, subject));
    const createdAt = this.now();
    const row = await this.db.transaction(async (tx) => {
      await tx.execute(TOTAL_LOCK);
      const open = await tx.$count(
        documentDrafts,
        and(
          eq(documentDrafts.createdBy, person.userId),
          sql`${documentDrafts.expiresAt} > ${createdAt}`,
        ),
      );
      if (open >= this.limits.open) throw full("open", this.limits.open);
      const [created] = await tx
        .insert(documentDrafts)
        .values({
          createdBy: person.userId,
          createdAt,
          expiresAt: new Date(createdAt.getTime() + LIFETIME_MS),
          ref,
          subject,
        })
        .returning();
      if (created === undefined) throw new Error("the draft was not created");
      return created;
    });
    return this.whole(row);
  }

  async get(person: Principal, id: string): Promise<DocumentDraft> {
    return this.whole(await this.find(person, id));
  }

  /** Deletes the draft with everything in it, and ends its call. */
  async discard(person: Principal, id: string): Promise<void> {
    await this.find(person, id);
    await this.db.delete(documentDrafts).where(eq(documentDrafts.id, id));
    this.calls.get(id)?.abort.abort();
  }

  /** Deletes the drafts whose time is over; how many. */
  async prune(): Promise<number> {
    const gone = await this.db
      .delete(documentDrafts)
      .where(lte(documentDrafts.expiresAt, this.now()))
      .returning({ id: documentDrafts.id });
    for (const { id } of gone) this.calls.get(id)?.abort.abort();
    return gone.length;
  }

  /** At the start of the server: what a former process was making comes no more. One process per install. */
  async endInterrupted(): Promise<void> {
    await this.db
      .update(documentDrafts)
      .set({ state: "failed", failure: { reason: "interrupted" } })
      .where(eq(documentDrafts.state, "running"));
  }

  /** Waits for the calls of this process: before the database closes, and in tests. */
  async settled(): Promise<void> {
    await Promise.all([...this.calls.values()].map(({ done }) => done));
  }

  // ------------------------------------------------------------------------------------- files

  /**
   * Adds a file, told by its content.
   *
   * @throws ApiProblem `invalid_draft_file`, `document_draft_full`, `payload_too_large`, `conflict` while the draft is
   *   being made, `service_unavailable` when too many Word files wait
   */
  async addFile(
    person: Principal,
    id: string,
    file: { readonly name: string; readonly data: Uint8Array },
  ): Promise<DocumentDraftFile> {
    this.requireStill(await this.find(person, id));
    const read = await this.read(file.data);
    return this.db.transaction(async (tx) => {
      await tx.execute(TOTAL_LOCK);
      this.requireStill(await this.find(person, id, tx));
      const [files, known] = await this.contents(id, tx);
      if (files.length >= this.limits.files) throw full("files", this.limits.files);
      if (read.type !== "word") {
        const sent = files
          .filter(({ type }) => type !== "word")
          .reduce((sum, { bytes }) => sum + bytes, 0);
        if (sent + file.data.byteLength > this.limits.sentBytes)
          throw full("sent_bytes", this.limits.sentBytes);
      }
      const hashes = new Set(known.map(({ hash }) => hash));
      const added = read.pictures.filter(({ hash }) => !hashes.has(hash));
      const bytes =
        (read.content?.byteLength ?? 0) +
        Buffer.byteLength(read.markdown) +
        added.reduce((sum, { content }) => sum + content.byteLength, 0);
      const [all] = await tx
        .select({ bytes: sql<number>`coalesce(sum(${documentDrafts.bytes}), 0)`.mapWith(Number) })
        .from(documentDrafts);
      if ((all?.bytes ?? 0) + bytes > this.limits.totalBytes)
        throw full("total", this.limits.totalBytes);
      for (const { content, ...picture } of added)
        await tx
          .insert(documentDraftPictures)
          .values({ draft: id, ...picture, bytes: content.byteLength, content });
      const [stored] = await tx
        .insert(documentDraftFiles)
        .values({
          draft: id,
          name: file.name,
          type: read.type,
          bytes: file.data.byteLength,
          content: read.content ?? null,
          markdown: read.markdown,
          lost: read.lost,
        })
        .returning({ id: documentDraftFiles.id });
      await tx
        .update(documentDrafts)
        .set({ bytes: sql`${documentDrafts.bytes} + ${bytes}` })
        .where(eq(documentDrafts.id, id));
      const [now, pictures] = await this.contents(id, tx);
      const shown = this.filesOf(now, pictures).find((one) => one.id === stored?.id);
      if (shown === undefined) throw new Error("the file was not stored");
      return shown;
    });
  }

  /** Takes a file out of the draft, with the pictures only it shows. */
  async removeFile(person: Principal, id: string, file: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      this.requireStill(await this.find(person, id, tx));
      const [gone] = await tx
        .delete(documentDraftFiles)
        .where(and(eq(documentDraftFiles.draft, id), eq(documentDraftFiles.id, file)))
        .returning({ id: documentDraftFiles.id });
      if (gone === undefined) throw notFound();
      const [left] = await this.contents(id, tx);
      const named = left.flatMap(({ markdown }) => picturesOf(markdown));
      await tx
        .delete(documentDraftPictures)
        .where(
          and(
            eq(documentDraftPictures.draft, id),
            named.length === 0 ? undefined : notInArray(documentDraftPictures.hash, named),
          ),
        );
      await tx
        .update(documentDrafts)
        .set({
          bytes: sql`(select coalesce(sum(coalesce(length(f.content), 0) + octet_length(f.markdown)), 0) from document_draft_files f where f.draft = ${id})
            + (select coalesce(sum(p.bytes), 0) from document_draft_pictures p where p.draft = ${id})`,
        })
        .where(eq(documentDrafts.id, id));
    });
  }

  async picture(person: Principal, id: string, hash: string) {
    await this.find(person, id);
    const [found] = await this.db
      .select({ type: documentDraftPictures.type, content: documentDraftPictures.content })
      .from(documentDraftPictures)
      .where(and(eq(documentDraftPictures.draft, id), eq(documentDraftPictures.hash, hash)));
    if (found === undefined) throw notFound();
    return found;
  }

  /** Puts pictures of the draft into the picture store, all or none, for a text that is about to be saved. */
  async keepPictures(person: Principal, id: string, hashes: readonly string[]): Promise<void> {
    await this.find(person, id);
    const asked = [...new Set(hashes)];
    const known = await this.db.$count(
      documentDraftPictures,
      and(eq(documentDraftPictures.draft, id), inArray(documentDraftPictures.hash, asked)),
    );
    if (known !== asked.length) throw notFound();
    const refused = await this.deps.pictures.addCleaned(person, asked, async (tx, hash) => {
      const [picture] = await tx
        .select()
        .from(documentDraftPictures)
        .where(and(eq(documentDraftPictures.draft, id), eq(documentDraftPictures.hash, hash)));
      return picture;
    });
    if (refused.size > 0)
      throw new ApiProblem("picture_refused", "An admin removed one of these pictures for good", {
        pictures: [...refused].sort(),
      });
  }

  // -------------------------------------------------------------------------------- the mark

  /** Remembers that these texts came from a draft, by the content id they have once they are saved. */
  async mark(
    texts: readonly { readonly document: string; readonly text: string }[],
  ): Promise<void> {
    const at = this.now();
    await this.db
      .insert(documentAiTexts)
      .values(
        texts.map(({ document, text }) => ({
          document,
          content: contentIdOf(storedText(text)),
          at,
        })),
      )
      .onConflictDoNothing();
  }

  // -------------------------------------------------------------------------------- the call

  /**
   * Checks everything that can be checked here, then sends the draft in the background. The rights are asked again: the
   * draft may be hours old.
   */
  async start(
    person: Principal,
    id: string,
    body: StartDocumentDraftRequest,
  ): Promise<DocumentDraft> {
    const row = await this.find(person, id);
    this.requireStill(row);
    const settings = await this.requireAvailable();
    const ref = row.ref;
    const compiled = await this.compiled(ref);
    const place = placeOf(compiled.result.model, row.subject);
    this.requireAllowed(person, ref, place);
    const { document } = place;
    const [files, pictures] = await this.contents(id);
    if (document === undefined && files.length === 0)
      throw new ApiProblem("invalid_edit", "A new document needs at least one file");
    // The count request sends the content too, so what cannot fit in any case is refused before it.
    const blocked = await blockedBudget(this.db, settings, "draft", this.now());
    if (blocked !== null)
      throw new ApiProblem("ai_budget_exhausted", "A token limit refuses the draft", {
        scope: blocked,
      });
    let base: string | null = null;
    let changes: Parameters<typeof documentDraftContext>[2] = [];
    if (document?.file !== undefined) {
      base = await this.deps.models.readFile(compiled.commit, document.file);
      const { standing } = await this.deps.approvals.approvalAt(ref, compiled.commit, document);
      changes = standing?.changes ?? [];
    }
    const [started] = await this.db
      .update(documentDrafts)
      .set({ state: "running", note: body.note, base, failure: null, result: null })
      // Of two clicks one starts it.
      .where(
        and(eq(documentDrafts.id, id), inArray(documentDrafts.state, ["open", "ready", "failed"])),
      )
      .returning();
    if (started === undefined) throw running();
    const input: Omit<DraftRequestInput, "files"> = {
      locale: body.locale,
      kind: place.kind,
      ...(document === undefined ? {} : { revises: { name: document.name, text: base ?? "" } }),
      context: documentDraftContext(compiled.result, place, changes),
      note: body.note.trim(),
    };
    await recordAuditSafely(
      this.deps.recordAudit,
      {
        type: "document-draft",
        actor: { userId: person.userId, tokenId: null, transport: "rest" },
        element: "document" in row.subject ? row.subject.document : row.subject.target,
        step: "document" in row.subject ? null : (row.subject.step ?? null),
        ref,
        commit: compiled.commit,
      },
      this.deps.log,
    );
    const abort = new AbortController();
    const done = this.run(id, settings, input, new Set(body.pictures), abort.signal).finally(() =>
      this.calls.delete(id),
    );
    this.calls.set(id, { abort, done });
    return this.whole(started, files, pictures);
  }

  /** Never rejects: what goes wrong is the draft's failure. */
  private async run(
    id: string,
    settings: AiSettings,
    input: Omit<DraftRequestInput, "files">,
    chosen: ReadonlySet<string>,
    discarded: AbortSignal,
  ): Promise<void> {
    let ended: { readonly result: DocumentDraft["result"] } | { readonly failure: Failure };
    try {
      ended = await this.call(
        settings,
        { ...input, files: await this.toSend(id, chosen) },
        discarded,
      );
    } catch (error) {
      this.deps.log.error({ err: error, draft: id }, "document draft failed");
      ended = { failure: { reason: "provider" } };
    }
    if (discarded.aborted) return;
    try {
      // A draft that was discarded or whose time was over meanwhile has no row any more.
      await this.db
        .update(documentDrafts)
        .set(
          "failure" in ended
            ? { state: "failed", failure: ended.failure }
            : { state: "ready", result: ended.result },
        )
        .where(and(eq(documentDrafts.id, id), eq(documentDrafts.state, "running")));
      this.deps.log.info(
        { draft: id, ...("failure" in ended ? { failure: ended.failure.reason } : {}) },
        "document draft ended",
      );
    } catch (error) {
      this.deps.log.error({ err: error, draft: id }, "the end of a document draft was not stored");
    }
  }

  private async call(
    settings: AiSettings,
    input: DraftRequestInput,
    discarded: AbortSignal,
  ): Promise<{ readonly result: DocumentDraft["result"] } | { readonly failure: Failure }> {
    const { anthropic } = this.deps;
    if (anthropic === null) return { failure: { reason: "disabled" } };
    const signal = AbortSignal.any([this.deps.signal, discarded]);
    let counting: InterviewAnthropicProblem | undefined;
    const outcome = await runBudgetedCall<InterviewAnthropicResult>(this.db, {
      callId: randomUUID(),
      // Each start is a draft of its own for the limit.
      interviewId: randomUUID(),
      purpose: "draft",
      request: documentDraftRequest(settings, input),
      count: async (request) => {
        try {
          return await anthropic.countTokens(request, signal);
        } catch (error) {
          if (error instanceof InterviewAnthropicError) counting = error.problem;
          throw error;
        }
      },
      generate: async (request: FrozenBudgetRequest) => {
        const result = await anthropic.generate(request, { signal });
        return { value: result, ...(result.usage ? { usage: result.usage } : {}) };
      },
      ...(this.deps.now ? { now: this.deps.now } : {}),
    });
    const sentFiles = input.files.length > 0;
    if (outcome.kind === "budget_exhausted") {
      const { scope } = outcome;
      return {
        failure: {
          reason: "budget",
          scope: scope === "draft_month" || scope === "month" ? scope : "draft",
        },
      };
    }
    if (outcome.kind === "ai_disabled") return { failure: { reason: "disabled" } };
    if (outcome.kind !== "completed" && outcome.kind !== "usage_unknown")
      return { failure: this.failed(counting, sentFiles) };
    const { message, problem } = outcome.value;
    if (problem !== undefined || message === null)
      return { failure: this.failed(problem, sentFiles) };
    const answer = message.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("");
    const result = documentDraftResult(answer, input);
    return result === undefined ? { failure: { reason: "invalid_response" } } : { result };
  }

  /** What a stop of the provider means for the person; one an admin can act on is kept for the admin's page. */
  private failed(problem: InterviewAnthropicProblem | undefined, sentFiles: boolean): Failure {
    if (this.deps.signal.aborted) return { reason: "interrupted" };
    // The provider takes this request without files, so it is a file it cannot read: no matter for an admin.
    if (problem === "request_rejected" && sentFiles) return { reason: "files_refused" };
    if (isProviderFailure(problem)) this.deps.providerStatus?.recordFailure(problem, this.now());
    if (problem === "refusal" || problem === "max_tokens") return { reason: problem };
    return {
      reason:
        problem === undefined || problem === "provider_error" || isProviderFailure(problem)
          ? "provider"
          : "invalid_response",
    };
  }

  /** The files with what the provider gets of each. */
  private async toSend(
    id: string,
    chosen: ReadonlySet<string>,
  ): Promise<DraftRequestInput["files"]> {
    const [files, pictures] = await this.contents(id);
    const sent = this.sentOf(files, pictures);
    const pdfs = new Map(
      (
        await this.db
          .select({ id: documentDraftFiles.id, content: documentDraftFiles.content })
          .from(documentDraftFiles)
          .where(and(eq(documentDraftFiles.draft, id), eq(documentDraftFiles.type, "pdf")))
      ).map((row) => [row.id, row.content]),
    );
    const contents = new Map(
      sent.size === 0
        ? []
        : (
            await this.db
              .select({ hash: documentDraftPictures.hash, content: documentDraftPictures.content })
              .from(documentDraftPictures)
              .where(
                and(
                  eq(documentDraftPictures.draft, id),
                  inArray(documentDraftPictures.hash, [...sent]),
                ),
              )
          ).map((row) => [row.hash, row.content] as const),
    );
    const known = new Map(pictures.map((picture) => [picture.hash, picture]));
    return files.map((file) => ({
      name: file.name,
      type: file.type,
      content: pdfs.get(file.id) ?? undefined,
      ...(file.type === "word" ? { markdown: file.markdown } : {}),
      pictures: picturesOf(file.markdown).flatMap((hash) => {
        const picture = known.get(hash);
        return picture === undefined
          ? []
          : [{ hash, type: picture.type, content: contents.get(hash), chosen: chosen.has(hash) }];
      }),
    }));
  }

  /** The pictures the provider gets: in their order, within its limits and those of one request. */
  private sentOf(files: readonly FileRow[], pictures: readonly PictureRow[]): Set<string> {
    const known = new Map(pictures.map((picture) => [picture.hash, picture]));
    const pdfs = files.filter(({ type }) => type === "pdf");
    const { pictureBytes, pictureSide, manyPictures, manySide } = DOCUMENT_DRAFT_LIMITS;
    const pick = (side: number) => {
      let bytes = pdfs.reduce((sum, file) => sum + file.bytes, 0);
      const sent = new Set<string>();
      for (const hash of files.flatMap(({ markdown }) => picturesOf(markdown))) {
        const picture = known.get(hash);
        if (picture === undefined || sent.has(hash) || sent.size === this.limits.pictures) continue;
        if (picture.bytes > pictureBytes || Math.max(picture.width, picture.height) > side)
          continue;
        if (bytes + picture.bytes > this.limits.sentBytes) continue;
        bytes += picture.bytes;
        sent.add(hash);
      }
      return sent;
    };
    const sent = pick(pictureSide);
    // With many blocks in one request the provider takes smaller pictures only.
    return sent.size + pdfs.length > manyPictures ? pick(manySide) : sent;
  }

  // -------------------------------------------------------------------------------- reading

  private async requireAvailable(): Promise<AiSettings> {
    const settings = await readAiSettings(this.db, this.deps.defaultModel);
    const { anthropic } = this.deps;
    if (!aiUses(settings, anthropic !== null).documentDrafts)
      throw new ApiProblem(
        "ai_unavailable",
        "Drafts of documents are switched off or have no key",
        {
          availability:
            settings.enabled && settings.documentDraftsEnabled ? "missing_key" : "disabled",
        },
      );
    return settings;
  }

  private async compiled(ref: string) {
    const compiled = await this.deps.models.getCompiled(ref);
    if (compiled === null) throw new ApiProblem("ref_not_found", `No ref ${ref}`);
    return compiled;
  }

  /** Whoever may write the document may ask for a draft of it. */
  private requireAllowed(person: Principal, ref: string, { department }: Place): void {
    const allowed = authorizeChange(person, {
      action: "propose",
      target: ref,
      paths: [`${documentFolder(department === undefined ? {} : { department })}draft.md`],
      transport: "rest",
    });
    if (!allowed.allowed)
      throw new ApiProblem("forbidden", "Not allowed to write this document", {
        reason: allowed.reason,
      });
  }

  private requireStill({ state }: Pick<DraftRow, "state">): void {
    if (state === "running") throw running();
  }

  /** The person's own draft; for everyone else, admins included, there is none. In a transaction it is locked. */
  private async find(person: Principal, id: string, tx?: Database): Promise<DraftRow> {
    const query = (tx ?? this.db)
      .select()
      .from(documentDrafts)
      .where(and(eq(documentDrafts.id, id), eq(documentDrafts.createdBy, person.userId)));
    const [row] = await (tx === undefined ? query : query.for("update"));
    if (row === undefined || row.expiresAt <= this.now()) throw notFound();
    return row;
  }

  private contents(id: string, db: Database = this.db): Promise<[FileRow[], PictureRow[]]> {
    return Promise.all([
      db
        .select(fileColumns)
        .from(documentDraftFiles)
        .where(eq(documentDraftFiles.draft, id))
        .orderBy(asc(documentDraftFiles.position)),
      db
        .select(pictureColumns)
        .from(documentDraftPictures)
        .where(eq(documentDraftPictures.draft, id)),
    ]);
  }

  private filesOf(files: readonly FileRow[], pictures: readonly PictureRow[]): DocumentDraftFile[] {
    const known = new Map(pictures.map((picture) => [picture.hash, picture]));
    const sent = this.sentOf(files, pictures);
    return files.map(({ markdown, ...file }) => ({
      ...file,
      pictures: picturesOf(markdown).flatMap((hash) => {
        const picture = known.get(hash);
        return picture === undefined ? [] : [{ ...picture, sent: sent.has(hash) }];
      }),
    }));
  }

  private async whole(
    row: DraftRow,
    files?: readonly FileRow[],
    pictures?: readonly PictureRow[],
  ): Promise<DocumentDraft> {
    const [ofFiles, ofPictures] =
      files === undefined || pictures === undefined
        ? await this.contents(row.id)
        : [files, pictures];
    return {
      ...summaryOf(row),
      base: row.base,
      files: this.filesOf(ofFiles, ofPictures),
      note: row.note,
      failure: row.failure,
      result: row.result,
    };
  }

  private async read(data: Uint8Array): Promise<{
    readonly type: DocumentDraftFile["type"];
    readonly markdown: string;
    readonly content?: Uint8Array;
    readonly lost: WordLost[];
    readonly pictures: readonly (Omit<PictureRow, "bytes"> & { readonly content: Uint8Array })[];
  }> {
    let found: DraftFileContent;
    try {
      found = draftFileContent(data);
    } catch (error) {
      if (!(error instanceof InvalidDraftFile)) throw error;
      const details: InvalidDraftFileDetails = { reason: error.reason };
      throw new ApiProblem("invalid_draft_file", error.message, details);
    }
    if (found.kind === "pdf")
      return { type: "pdf", markdown: "", content: data, lost: [], pictures: [] };
    if (found.kind === "picture") {
      const { kind: _, ...picture } = found;
      return {
        type: "picture",
        markdown: `![](picture:${picture.hash})`,
        lost: [],
        pictures: [picture],
      };
    }
    const { uploads, pictureLimits } = this.deps;
    try {
      const word = await this.deps.readWord(
        data,
        wordReadLimits({
          maxBytes: uploads.maxBytes,
          maxPictureBytes: pictureLimits.maxBytes,
          maxTextBytes: MAX_DOCUMENT_BYTES,
        }),
      );
      return {
        type: "word",
        markdown: word.markdown,
        lost: [...word.lost],
        pictures: word.pictures.map(({ hash, type, width, height, content }) => ({
          hash,
          type,
          width,
          height,
          content,
        })),
      };
    } catch (error) {
      if (!(error instanceof WordFileError)) throw error;
      if (error.reason === "too_large") {
        const details: PayloadTooLargeDetails = { limit: "maxBytes", ...uploads };
        throw new ApiProblem("payload_too_large", error.message, details);
      }
      const details: InvalidDraftFileDetails = { word: error.reason };
      throw new ApiProblem("invalid_draft_file", error.message, details);
    }
  }
}

const summaryOf = (row: DraftRow): DocumentDraftSummary => ({
  id: row.id,
  ref: row.ref as DocumentDraftSummary["ref"],
  subject: row.subject,
  state: row.state,
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
});

/** What `subject` is on this version. @throws ApiProblem `element_not_found`, `invalid_edit` for one with an address */
function placeOf(
  model: Parameters<typeof describedTarget>[0],
  subject: DocumentDraftSubject,
): Place {
  if ("document" in subject) {
    const { document: key } = subject;
    const found = Object.hasOwn(model.elements, key)
      ? model.elements[key as DocumentKey]
      : undefined;
    if (found?.kind !== "document") throw new ApiProblem("element_not_found", `No document ${key}`);
    if (found.file === undefined)
      throw new ApiProblem("invalid_edit", "The text of this document is kept elsewhere");
    return {
      department: found.department,
      describes: found.describes,
      kind: found.documentKind ?? "work_instruction",
      document: found,
    };
  }
  const { target, step, kind } = subject;
  const element = Object.hasOwn(model.elements, target) ? model.elements[target] : undefined;
  const department = element?.kind === "process" ? element.department : undefined;
  const line: DocumentTarget = { target, ...(step === undefined ? {} : { step }) };
  const described = describedTarget(model, department === undefined ? {} : { department }, line);
  if (described === undefined)
    throw new ApiProblem("element_not_found", `Nothing to describe: ${target}`);
  return { department, describes: [line], kind, document: undefined };
}

/**
 * Which of these texts came from a draft of the AI, each by its document's key in that version and its content id. A text
 * that is marked under a key the version does not have any more (`has`) belongs to a renamed document.
 */
export async function aiTextsAmong(
  db: Database,
  texts: readonly { readonly document: string; readonly content: string }[],
  has: (key: string) => boolean = () => true,
): Promise<(text: { readonly document: string; readonly content: string }) => boolean> {
  if (texts.length === 0) return () => false;
  const rows = await db
    .select({ document: documentAiTexts.document, content: documentAiTexts.content })
    .from(documentAiTexts)
    .where(inArray(documentAiTexts.content, [...new Set(texts.map(({ content }) => content))]));
  return ({ document, content }) =>
    rows.some(
      (row) => row.content === content && (row.document === document || !has(row.document)),
    );
}
