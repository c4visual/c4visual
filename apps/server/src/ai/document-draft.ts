// Drafts of documents (#577): a person uploads files and gets one text, or a revision of the one that is there, which
// opens unsaved in the editor. Working data of that person in PostgreSQL, gone after 24 hours at the latest. One provider
// call without tools per start, on the ledger as `draft`; it runs on while the person waits or leaves the page.

import {
  type AiSettings,
  type CreateDocumentDraftRequest,
  DOCUMENT_DRAFT_LIMITS,
  type DocumentDraft,
  type DocumentDraftFile,
  type DocumentDraftResult,
  type DocumentDraftSubject,
  type DocumentDraftSummary,
  type DocumentDraftsResponse,
  draftPicturesSent,
  type InvalidDraftFileDetails,
  type PayloadTooLargeDetails,
  type StartDocumentDraftRequest,
  sentLosses,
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
import { and, asc, desc, eq, inArray, notInArray, sql } from "drizzle-orm";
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
import { blockedBudget } from "./budget-state.ts";
import {
  type DraftRequestInput,
  documentDraftRequest,
  documentDraftResult,
} from "./document-draft-request.ts";
import { type DraftFileContent, draftFileContent, InvalidDraftFile } from "./draft-files.ts";
import {
  DRAFTS_LOCK,
  type DraftRow,
  type DraftRuns,
  draftFull,
  draftReady,
  draftRunning,
} from "./draft-runs.ts";
import { aiUses, readAiSettings } from "./settings.ts";

const HOUR_MS = 60 * 60_000;
/** How often drafts whose time is over are deleted. */
export const DOCUMENT_DRAFT_PRUNE_INTERVAL_MS = HOUR_MS / 2;
/** An hour less than promised, so that the next prune is still within the promise. */
export const DRAFT_LIFETIME_MS = (DOCUMENT_DRAFT_LIMITS.hours - 1) * HOUR_MS;

/** `DOCUMENT_DRAFT_LIMITS`, which tests make small. */
export type DocumentDraftLimits = Readonly<
  Record<
    "files" | "sentBytes" | "pictures" | "open" | "running" | "runningInAll" | "totalBytes",
    number
  >
>;

export interface DocumentDraftServiceDeps {
  readonly db: Database;
  readonly models: ModelService;
  readonly approvals: Pick<DocumentApprovals, "approvalAt">;
  readonly pictures: Pick<PictureService, "addCleaned">;
  readonly readWord: ReadWordFunction;
  readonly uploads: UploadConfig;
  readonly pictureLimits: Pick<PicturesConfig, "maxBytes">;
  readonly runs: DraftRuns;
  readonly keyConfigured: boolean;
  readonly recordAudit: RecordAudit;
  readonly log: {
    error(object: object, message: string): void;
    info(object: object, message: string): void;
  };
  readonly defaultModel?: string;
  readonly limits?: DocumentDraftLimits;
  readonly now?: () => Date;
}

type FileRow = Pick<
  typeof documentDraftFiles.$inferSelect,
  "id" | "name" | "type" | "bytes" | "markdown" | "lost"
>;
type PictureRow = Pick<
  typeof documentDraftPictures.$inferSelect,
  "hash" | "type" | "width" | "height" | "bytes" | "chosen"
>;

/** The rows of `document_drafts` that are of one document: the table's types hold those of test cases (#578) too. */
type DocumentRow = DraftRow & {
  readonly subject: DocumentDraftSubject;
  readonly result: DocumentDraftResult | null;
};

const notFound = () => new ApiProblem("document_draft_not_found", "No such draft");
const pictureColumns = {
  hash: documentDraftPictures.hash,
  type: documentDraftPictures.type,
  width: documentDraftPictures.width,
  height: documentDraftPictures.height,
  bytes: documentDraftPictures.bytes,
  chosen: documentDraftPictures.chosen,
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
    const read = async () =>
      (await this.db
        .select()
        .from(documentDrafts)
        .where(and(eq(documentDrafts.createdBy, person.userId), eq(documentDrafts.use, "document")))
        .orderBy(desc(documentDrafts.createdAt), desc(documentDrafts.id))) as DocumentRow[];
    let rows = await read();
    if (await this.deps.runs.endLost(rows)) rows = await read();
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
      await tx.execute(DRAFTS_LOCK);
      const open = await tx.$count(
        documentDrafts,
        and(
          eq(documentDrafts.createdBy, person.userId),
          // Each use counts its own: the person is told to discard one, and finds only those here.
          eq(documentDrafts.use, "document"),
          sql`${documentDrafts.expiresAt} > ${createdAt}`,
        ),
      );
      if (open >= this.limits.open) throw draftFull("open", this.limits.open);
      const [created] = await tx
        .insert(documentDrafts)
        .values({
          createdBy: person.userId,
          createdAt,
          expiresAt: new Date(createdAt.getTime() + DRAFT_LIFETIME_MS),
          ref,
          subject,
        })
        .returning();
      if (created === undefined) throw new Error("the draft was not created");
      return created as DocumentRow;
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
    this.deps.runs.stop(id);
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
      await tx.execute(DRAFTS_LOCK);
      this.requireStill(await this.find(person, id, tx));
      const [files, known] = await this.contents(id, tx);
      if (files.length >= this.limits.files) throw draftFull("files", this.limits.files);
      if (read.type !== "word") {
        const sent = files
          .filter(({ type }) => type !== "word")
          .reduce((sum, { bytes }) => sum + bytes, 0);
        if (sent + file.data.byteLength > this.limits.sentBytes)
          throw draftFull("sent_bytes", this.limits.sentBytes);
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
        throw draftFull("total", this.limits.totalBytes);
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

  /**
   * Remembers that these texts came from a draft, by the content id they have once they are saved. Only of documents the
   * person may write: the mark stays with the text.
   */
  async mark(
    person: Principal,
    texts: readonly { readonly document: DocumentKey; readonly text: string }[],
  ): Promise<void> {
    for (const { document } of texts)
      this.requireAllowed(person, "main", { department: departmentOf(document) });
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
    if (row.state === "ready") throw draftReady();
    const settings = await this.requireAvailable();
    const ref = row.ref;
    const compiled = await this.compiled(ref);
    const place = placeOf(compiled.result.model, row.subject);
    this.requireAllowed(person, ref, place);
    // The text that is revised, the process and what changed there are read from this version.
    if (compiled.commit !== body.commit)
      throw new ApiProblem("conflict", "The version changed since the notice was shown");
    const { document } = place;
    const [files, pictures] = await this.contents(id);
    const chosen = new Set(body.pictures);
    const sendsFiles = files.some((file) => isSent(file, chosen));
    if (document === undefined && !sendsFiles)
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
    const input: Omit<DraftRequestInput, "files"> = {
      locale: body.locale,
      kind: place.kind,
      ...(document === undefined ? {} : { revises: { name: document.name, text: base ?? "" } }),
      context: documentDraftContext(compiled.result, place, changes),
      note: body.note.trim(),
    };
    const started = (await this.deps.runs.begin(row, { note: body.note, base }, (tx) =>
      this.requireConfirmed(id, body, tx),
    )) as DocumentRow;
    // At once: a draft that is discarded from here on ends its call.
    let sent: DraftRequestInput | undefined;
    this.deps.runs.run(id, {
      sendsFiles,
      request: async () => {
        sent = { ...input, files: await this.toSend(id, chosen) };
        return documentDraftRequest(settings, sent);
      },
      parse: (answer) => (sent === undefined ? undefined : documentDraftResult(answer, sent)),
    });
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
    return this.whole(
      started,
      files,
      pictures.map((picture) => ({ ...picture, chosen: chosen.has(picture.hash) })),
    );
  }

  /** What the person confirmed is what is sent: another tab may have changed the files since their page showed them. */
  private async requireConfirmed(
    id: string,
    confirmed: Pick<StartDocumentDraftRequest, "files" | "pictures">,
    tx: Database,
  ): Promise<void> {
    const [files, pictures] = await this.contents(id, tx);
    const named = new Set(confirmed.files);
    const known = new Set(pictures.map(({ hash }) => hash));
    if (
      files.length !== named.size ||
      !files.every((file) => named.has(file.id)) ||
      !confirmed.pictures.every((hash) => known.has(hash))
    )
      throw new ApiProblem("conflict", "The files of the draft have changed since");
  }

  /** The files with what the provider gets of each: nothing of a picture that is not chosen, and no file of only that. */
  private async toSend(
    id: string,
    chosen: ReadonlySet<string>,
  ): Promise<DraftRequestInput["files"]> {
    // Remembered, so that a second try starts with the same choice.
    await this.db
      .update(documentDraftPictures)
      .set({
        chosen:
          chosen.size === 0
            ? false
            : sql<boolean>`${inArray(documentDraftPictures.hash, [...chosen])}`,
      })
      .where(eq(documentDraftPictures.draft, id));
    const [all, pictures] = await this.contents(id);
    const files = all.filter((file) => isSent(file, chosen));
    const known = new Map(pictures.map((picture) => [picture.hash, picture]));
    const picturesIn = ({ markdown }: FileRow) =>
      picturesOf(markdown).flatMap((hash) => known.get(hash) ?? []);
    const sent = draftPicturesSent(
      files.map((file) => ({ ...file, pictures: picturesIn(file) })),
      (hash) => chosen.has(hash),
      this.limits,
    );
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
    return files.map((file) => ({
      name: file.name,
      type: file.type,
      content: pdfs.get(file.id) ?? undefined,
      ...(file.type === "word" ? { markdown: file.markdown } : {}),
      pictures: picturesIn(file)
        .filter(({ hash }) => chosen.has(hash))
        .map(({ hash, type }) => ({ hash, type, content: contents.get(hash) })),
    }));
  }

  // -------------------------------------------------------------------------------- reading

  private async requireAvailable(): Promise<AiSettings> {
    const settings = await readAiSettings(this.db, this.deps.defaultModel);
    if (!aiUses(settings, this.deps.keyConfigured).documentDrafts)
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
  private requireAllowed(
    person: Principal,
    ref: string,
    { department }: Pick<Place, "department">,
  ): void {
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
    if (state === "running") throw draftRunning();
  }

  /** The person's own draft; for everyone else, admins included, there is none. In a transaction it is locked. */
  private async find(person: Principal, id: string, tx?: Database): Promise<DocumentRow> {
    const query = () =>
      (tx ?? this.db)
        .select()
        .from(documentDrafts)
        .where(
          and(
            eq(documentDrafts.id, id),
            eq(documentDrafts.createdBy, person.userId),
            eq(documentDrafts.use, "document"),
          ),
        );
    let [row] = await (tx === undefined ? query() : query().for("update"));
    if (tx === undefined && row !== undefined && (await this.deps.runs.endLost([row])))
      [row] = await query();
    if (row === undefined || row.expiresAt <= this.now()) throw notFound();
    return row as DocumentRow;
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
    return files.map(({ markdown, ...file }) => ({
      ...file,
      ...sentLosses(file.lost),
      pictures: picturesOf(markdown).flatMap((hash) => known.get(hash) ?? []),
    }));
  }

  private async whole(
    row: DocumentRow,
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
    readonly pictures: readonly (Omit<PictureRow, "bytes" | "chosen"> & {
      readonly content: Uint8Array;
    })[];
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

/** A picture file that is not chosen stays here, with its name. */
const isSent = ({ type, markdown }: FileRow, chosen: ReadonlySet<string>) =>
  type !== "picture" || picturesOf(markdown).some((hash) => chosen.has(hash));

/** Whose a document is, by its key: `document:<department>.<id>`, or the catalog's `document:<id>`. */
const departmentOf = (key: string): OrgKey | undefined => {
  const [department, id] = key.slice("document:".length).split(".");
  return id === undefined ? undefined : `org:${department}`;
};

const summaryOf = (row: DocumentRow): DocumentDraftSummary => ({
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
 * that is marked under a key the version does not have any more (`has`) belongs to a renamed document of the same
 * department: whoever may mark a text there says nothing about another one's.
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
      (row) =>
        row.content === content &&
        (row.document === document ||
          (departmentOf(row.document) === departmentOf(document) && !has(row.document))),
    );
}
