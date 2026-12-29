import {
  type InvalidWordFileDetails,
  lossesOf,
  type PayloadTooLargeDetails,
  type PictureType,
  sentLosses,
  type UploadedPicture,
  WORD_IMPORT_LIMITS,
  WORD_LOST_KINDS,
  type WordImport,
  type WordImportFile,
  type WordImportFileText,
  type WordImportFullDetails,
  type WordLost,
} from "@c4visual/api-contract";
import { WordFileError, wordReadLimits } from "@c4visual/import";
import { MAX_DOCUMENT_BYTES, picturesOf, replacePictures } from "@c4visual/model";
import { and, asc, desc, eq, inArray, lte, notInArray, sql } from "drizzle-orm";
import type { Principal } from "../auth/permissions.ts";
import type { PicturesConfig, UploadConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { wordImportFiles, wordImportPictures, wordImports } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { PictureService } from "../pictures/service.ts";
import { KeyedLock } from "../proposals/keyed-lock.ts";
import type { ReadWordFunction } from "../write/import-reader.ts";

// Word files on their way to becoming documents (ADR-0049): working data of one person, in PostgreSQL until
// it is saved, discarded or over. Nothing of it reaches git or the picture store before `save`.

const HOUR_MS = 60 * 60_000;

/** How often imports whose time is over are deleted. */
export const WORD_IMPORT_PRUNE_INTERVAL_MS = HOUR_MS / 2;

/** An hour less than promised, so that the next prune is still within the promise. */
const LIFETIME_MS = (WORD_IMPORT_LIMITS.hours - 1) * HOUR_MS;

type Person = Pick<Principal, "userId">;

/** `WORD_IMPORT_LIMITS`, which tests make small. */
export type WordImportLimits = Readonly<
  Record<"files" | "bytes" | "personBytes" | "totalBytes" | "open", number>
>;

export interface WordImportServiceDeps {
  readonly db: Database;
  readonly readWord: ReadWordFunction;
  readonly pictures: Pick<PictureService, "addCleaned" | "refusedOf">;
  readonly uploads: UploadConfig;
  readonly pictureLimits: Pick<PicturesConfig, "maxBytes">;
  readonly limits?: WordImportLimits;
  readonly now?: () => Date;
}

/** A picture of an import as it is served. */
export interface WordImportPicture {
  readonly type: PictureType;
  readonly content: Uint8Array;
}

/**
 * Taken by every file that is stored, before the row of its import, so that the total of all imports holds with
 * files sent at the same time.
 */
const TOTAL_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('c4v:word-imports', 0))`;

const notFound = () => new ApiProblem("word_import_not_found", "No such import");

const pictureColumns = {
  hash: wordImportPictures.hash,
  type: wordImportPictures.type,
  width: wordImportPictures.width,
  height: wordImportPictures.height,
  bytes: wordImportPictures.bytes,
};

/** An import while it is being saved ({@link WordImportService.save}). */
export interface WordImportSave {
  /** Its files in the order they were added. */
  readonly files: readonly WordImportFileText[];
  /**
   * Which of the files are nothing any more without the pictures that an admin removed for good since they were read,
   * each with its refusal: told before the files are put together, so that such a one holds up no other.
   */
  emptied(): Promise<ReadonlyMap<string, ApiProblem>>;
  /**
   * Puts the pictures of these files into the picture store, all or none, and answers the files as they may become
   * documents: without a picture that an admin removed for good since the file was read, which is listed as lost.
   *
   * @throws ApiProblem `invalid_word_file` (`empty`) when nothing is left of a file without such a picture
   */
  take(ids: readonly string[]): Promise<WordImportFileText[]>;
  /** These files are documents of a proposal now: they leave the import, which goes with its last file. */
  done(ids: readonly string[]): Promise<void>;
}

export class WordImportService {
  private readonly db: Database;
  private readonly deps: WordImportServiceDeps;
  private readonly limits: WordImportLimits;
  private readonly now: () => Date;
  /** Imports being saved: neither a prune nor a second save touches them. One process per install. */
  private readonly saving = new Set<string>();
  /** Per target: ids and files are chosen and their proposal is made by one request at a time (`propose.ts`). */
  readonly choosing = new KeyedLock();

  constructor(deps: WordImportServiceDeps) {
    this.db = deps.db;
    this.deps = deps;
    this.limits = deps.limits ?? WORD_IMPORT_LIMITS;
    this.now = deps.now ?? (() => new Date());
  }

  /** Opens an import. A person with too many loses their own oldest, never another person's. */
  async create(person: Person): Promise<WordImport> {
    const createdAt = this.now();
    const expiresAt = new Date(createdAt.getTime() + LIFETIME_MS);
    return this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(wordImports)
        .values({ createdBy: person.userId, createdAt, expiresAt })
        .returning({ id: wordImports.id });
      if (created === undefined) throw new Error("the import was not created");
      // Locked before `saving` is read: a save that starts now waits, and finds its import gone.
      const older = await tx
        .select({ id: wordImports.id })
        .from(wordImports)
        .where(eq(wordImports.createdBy, person.userId))
        .orderBy(desc(wordImports.createdAt), desc(wordImports.id))
        .for("update");
      const dropped = older
        .map(({ id }) => id)
        .filter((id) => id !== created.id && !this.saving.has(id))
        .slice(this.limits.open - 1);
      if (dropped.length > 0) await tx.delete(wordImports).where(inArray(wordImports.id, dropped));
      return {
        id: created.id,
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
        maxFileBytes: this.deps.uploads.maxBytes,
        files: [],
      };
    });
  }

  /**
   * Reads a Word file and adds it to the import.
   *
   * @throws ApiProblem `word_import_not_found`, `word_import_full`, `invalid_word_file`,
   *   `payload_too_large`, `service_unavailable` when too many files wait
   */
  async addFile(
    person: Person,
    id: string,
    file: { readonly name: string; readonly data: Uint8Array },
  ): Promise<WordImportFileText> {
    // Before the work, and again when its result is stored.
    await this.requireRoom(this.db, person, await this.find(person, id), file.data.byteLength);
    const read = await this.read(file.data);
    const refused = await this.deps.pictures.refusedOf(read.pictures.map(({ hash }) => hash));
    const text = withoutPictures(read, refused);
    if (isEmpty(text)) throw nothingLeft(file);
    const pictures = read.pictures.filter(({ hash }) => !refused.has(hash));

    return this.db.transaction(async (tx) => {
      await tx.execute(TOTAL_LOCK);
      const found = await this.find(person, id, tx);
      const known = new Set(
        (
          await tx
            .select({ hash: wordImportPictures.hash })
            .from(wordImportPictures)
            .where(eq(wordImportPictures.import, id))
        ).map(({ hash }) => hash),
      );
      const added = pictures.filter(({ hash }) => !known.has(hash));
      const bytes =
        file.data.byteLength +
        Buffer.byteLength(text.markdown) +
        added.reduce((sum, { content }) => sum + content.byteLength, 0);
      await this.requireRoom(tx, person, found, bytes);
      for (const { hash, type, width, height, content } of added)
        await tx
          .insert(wordImportPictures)
          .values({ import: id, hash, type, width, height, bytes: content.byteLength, content });
      const [stored] = await tx
        .insert(wordImportFiles)
        .values({
          import: id,
          name: file.name,
          bytes: file.data.byteLength,
          content: file.data,
          ...text,
        })
        .returning({ id: wordImportFiles.id });
      if (stored === undefined) throw new Error("the file was not stored");
      await tx
        .update(wordImports)
        .set({ bytes: sql`${wordImports.bytes} + ${bytes}` })
        .where(eq(wordImports.id, id));
      return {
        id: stored.id,
        name: file.name,
        bytes: file.data.byteLength,
        pictures: pictures.map(({ hash, type, width, height, content }) => ({
          hash,
          type,
          width,
          height,
          bytes: content.byteLength,
        })),
        ...text,
        ...sentLosses(text.lost),
      };
    });
  }

  /** The import with its files, without their texts. */
  async get(person: Person, id: string): Promise<WordImport> {
    const { createdAt, expiresAt } = await this.find(person, id);
    const files = await this.texts(id);
    return {
      id,
      createdAt: createdAt.toISOString(),
      expiresAt: expiresAt.toISOString(),
      files: files.map(({ markdown: _, ...file }): WordImportFile => file),
    };
  }

  async file(person: Person, id: string, file: string): Promise<WordImportFileText> {
    await this.find(person, id);
    const [found] = await this.texts(id, file);
    if (found === undefined) throw notFound();
    return found;
  }

  /** The Word file as it was brought in. */
  async original(person: Person, id: string, file: string) {
    await this.find(person, id);
    const [found] = await this.db
      .select({ name: wordImportFiles.name, content: wordImportFiles.content })
      .from(wordImportFiles)
      .where(and(eq(wordImportFiles.import, id), eq(wordImportFiles.id, file)));
    if (found === undefined) throw notFound();
    return found;
  }

  async picture(person: Person, id: string, hash: string): Promise<WordImportPicture> {
    await this.find(person, id);
    const [found] = await this.db
      .select({ type: wordImportPictures.type, content: wordImportPictures.content })
      .from(wordImportPictures)
      .where(and(eq(wordImportPictures.import, id), eq(wordImportPictures.hash, hash)));
    if (found === undefined) throw notFound();
    return found;
  }

  /** Takes a file out of the import, with the pictures only it shows. */
  async removeFile(person: Person, id: string, file: string): Promise<void> {
    await this.file(person, id, file);
    await this.db.transaction(async (tx) => {
      await this.findUnsaved(person, id, tx);
      await this.dropFiles(tx, id, [file]);
    });
  }

  /** Deletes the import with everything in it. */
  async discard(person: Person, id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      await this.findUnsaved(person, id, tx);
      await tx.delete(wordImports).where(eq(wordImports.id, id));
    });
  }

  /**
   * Holds the import while `work` makes documents of its files, so that neither a prune nor a second save touches
   * it. What `work` finished leaves the import at once ({@link WordImportSave.done}); everything else stays, also
   * when `work` fails, to be saved again. A picture whose document was not made stays in the store, where an admin
   * finds it under "unused".
   *
   * @throws ApiProblem `word_import_not_found`, `conflict` while it is being saved; whatever `work` throws
   */
  async save<T>(
    person: Person,
    id: string,
    work: (save: WordImportSave) => Promise<T>,
  ): Promise<T> {
    if (this.saving.has(id)) {
      await this.find(person, id);
      throw new ApiProblem("conflict", "The import is being saved");
    }
    this.saving.add(id);
    try {
      // `saving` is set and the row was free once: a removal under way is over, and a later one is refused.
      await this.db.transaction((tx) => this.find(person, id, tx));
      const files = await this.texts(id);
      return await work({
        files,
        emptied: async () => {
          const hashes = files.flatMap(({ pictures }) => pictures.map(({ hash }) => hash));
          const refused = await this.deps.pictures.refusedOf([...new Set(hashes)]);
          return new Map(
            files
              .filter((file) =>
                isEmpty(withoutPictures({ markdown: file.markdown, lost: [] }, refused)),
              )
              .map((file) => [file.id, nothingLeft(file)]),
          );
        },
        take: (ids) =>
          this.withStoredPictures(
            person,
            id,
            files.filter((file) => ids.includes(file.id)),
          ),
        done: (ids) =>
          this.db.transaction(async (tx) => {
            // A file that is being added counts, with the pictures it shares with these.
            await tx
              .select({ id: wordImports.id })
              .from(wordImports)
              .where(eq(wordImports.id, id))
              .for("update");
            await this.dropFiles(tx, id, ids);
            if ((await tx.$count(wordImportFiles, eq(wordImportFiles.import, id))) === 0)
              await tx.delete(wordImports).where(eq(wordImports.id, id));
          }),
      });
    } finally {
      this.saving.delete(id);
    }
  }

  private async withStoredPictures(
    person: Person,
    id: string,
    files: readonly WordImportFileText[],
  ): Promise<WordImportFileText[]> {
    // Those the texts name, also one that the import lacks.
    const hashes = [...new Set(files.flatMap(({ markdown }) => picturesOf(markdown)))];
    const refused = await this.deps.pictures.addCleaned(person, hashes, async (tx, hash) => {
      const [picture] = await tx
        .select({ ...pictureColumns, content: wordImportPictures.content })
        .from(wordImportPictures)
        .where(and(eq(wordImportPictures.import, id), eq(wordImportPictures.hash, hash)));
      // All or none: a document must not name a picture that nobody stored.
      if (picture === undefined) throw new Error("a picture of the import is gone");
      return picture;
    });
    return files.map((file) => {
      const text = withoutPictures({ markdown: file.markdown, lost: lossesOf(file) }, refused);
      // As when it was read: a page that was one scanned picture is no document without it.
      if (isEmpty(text)) throw nothingLeft(file);
      return {
        ...file,
        ...text,
        ...sentLosses(text.lost),
        pictures: file.pictures.filter(({ hash }) => !refused.has(hash)),
      };
    });
  }

  /** Deletes files of an import and the pictures no other file of it shows, and gives their room back. */
  private async dropFiles(tx: Database, id: string, ids: readonly string[]): Promise<void> {
    const gone = await tx
      .delete(wordImportFiles)
      .where(and(eq(wordImportFiles.import, id), inArray(wordImportFiles.id, [...ids])))
      .returning({ bytes: wordImportFiles.bytes, markdown: wordImportFiles.markdown });
    const left = await tx
      .select({ markdown: wordImportFiles.markdown })
      .from(wordImportFiles)
      .where(eq(wordImportFiles.import, id));
    const shown = [...new Set(left.flatMap(({ markdown }) => picturesOf(markdown)))];
    const pictures = await tx
      .delete(wordImportPictures)
      .where(
        and(
          eq(wordImportPictures.import, id),
          shown.length === 0 ? undefined : notInArray(wordImportPictures.hash, shown),
        ),
      )
      .returning({ bytes: wordImportPictures.bytes });
    const freed = [
      ...gone.flatMap(({ bytes, markdown }) => [bytes, Buffer.byteLength(markdown)]),
      ...pictures.map(({ bytes }) => bytes),
    ].reduce((sum, bytes) => sum + bytes, 0);
    await tx
      .update(wordImports)
      .set({ bytes: sql`greatest(0, ${wordImports.bytes} - ${freed})` })
      .where(eq(wordImports.id, id));
  }

  /** Deletes the imports whose time is over; answers how many. */
  async prune(): Promise<number> {
    return this.db.transaction(async (tx) => {
      const over = await tx
        .select({ id: wordImports.id })
        .from(wordImports)
        .where(lte(wordImports.expiresAt, this.now()))
        .orderBy(desc(wordImports.createdAt), desc(wordImports.id))
        .for("update");
      const gone = over.map(({ id }) => id).filter((id) => !this.saving.has(id));
      if (gone.length > 0) await tx.delete(wordImports).where(inArray(wordImports.id, gone));
      return gone.length;
    });
  }

  /** The person's own import, held until the end of the transaction, unless it is being saved. */
  private async findUnsaved(person: Person, id: string, tx: Database): Promise<void> {
    await this.find(person, id, tx);
    // Only now: a save that starts later waits for this transaction.
    if (this.saving.has(id)) throw new ApiProblem("conflict", "The import is being saved");
  }

  /** The person's own import, while its time is not over; in a transaction, held until its end. */
  private async find(person: Person, id: string, tx?: Database) {
    const query = (tx ?? this.db)
      .select()
      .from(wordImports)
      .where(and(eq(wordImports.id, id), eq(wordImports.createdBy, person.userId)));
    const [found] = await (tx === undefined ? query : query.for("update"));
    if (found === undefined || found.expiresAt <= this.now()) throw notFound();
    return found;
  }

  private async requireRoom(
    db: Database,
    person: Person,
    { id, bytes }: { readonly id: string; readonly bytes: number },
    added: number,
  ): Promise<void> {
    const full = (limit: WordImportFullDetails["limit"], max: number) => {
      const details: WordImportFullDetails = { limit, max };
      return new ApiProblem("word_import_full", "The import takes no more", details);
    };
    const { files, bytes: maxBytes, personBytes, totalBytes } = this.limits;
    if ((await db.$count(wordImportFiles, eq(wordImportFiles.import, id))) >= files)
      throw full("files", files);
    if (bytes + added > maxBytes) throw full("bytes", maxBytes);
    const [all] = await db
      .select({
        bytes: sql<number>`coalesce(sum(${wordImports.bytes}), 0)`.mapWith(Number),
        own: sql<number>`coalesce(sum(${wordImports.bytes}) filter (where ${wordImports.createdBy} = ${person.userId}), 0)`.mapWith(
          Number,
        ),
      })
      .from(wordImports);
    if ((all?.own ?? 0) + added > personBytes) throw full("person", personBytes);
    if ((all?.bytes ?? 0) + added > totalBytes) throw full("total", totalBytes);
  }

  private async read(data: Uint8Array) {
    const { uploads, pictureLimits } = this.deps;
    try {
      return await this.deps.readWord(
        data,
        wordReadLimits({
          maxBytes: uploads.maxBytes,
          maxPictureBytes: pictureLimits.maxBytes,
          maxTextBytes: MAX_DOCUMENT_BYTES,
        }),
      );
    } catch (error) {
      if (!(error instanceof WordFileError)) throw error;
      if (error.reason === "too_large") {
        const details: PayloadTooLargeDetails = { limit: "maxBytes", ...uploads };
        throw new ApiProblem("payload_too_large", error.message, details);
      }
      throw invalidWordFile(error.reason, error.message);
    }
  }

  /** The files of an import, or one of them, with the pictures each text names. */
  private async texts(id: string, file?: string): Promise<WordImportFileText[]> {
    const [files, pictures] = await Promise.all([
      this.db
        .select({
          id: wordImportFiles.id,
          name: wordImportFiles.name,
          bytes: wordImportFiles.bytes,
          markdown: wordImportFiles.markdown,
          lost: wordImportFiles.lost,
        })
        .from(wordImportFiles)
        .where(
          and(
            eq(wordImportFiles.import, id),
            file === undefined ? undefined : eq(wordImportFiles.id, file),
          ),
        )
        .orderBy(asc(wordImportFiles.position)),
      this.db
        .select(pictureColumns)
        .from(wordImportPictures)
        .where(eq(wordImportPictures.import, id)),
    ]);
    const known = new Map(
      pictures.map((picture): [string, UploadedPicture] => [picture.hash, picture]),
    );
    return files.map((row) => ({
      ...row,
      ...sentLosses(row.lost),
      pictures: picturesOf(row.markdown).flatMap((hash) => known.get(hash) ?? []),
    }));
  }
}

function invalidWordFile(reason: InvalidWordFileDetails["reason"], message: string): ApiProblem {
  const details: InvalidWordFileDetails = { reason };
  return new ApiProblem("invalid_word_file", message, details);
}

const isEmpty = ({ markdown }: { readonly markdown: string }) => markdown.trim() === "";

const nothingLeft = ({ name }: { readonly name: string }) =>
  invalidWordFile("empty", `Nothing is left of the text of ${name}`);

/** The text without the pictures an admin removed for good, which it lists as lost. */
function withoutPictures(
  { markdown, lost }: { readonly markdown: string; readonly lost: readonly WordLost[] },
  removed: ReadonlySet<string>,
): { markdown: string; lost: WordLost[] } {
  let count = 0;
  const text = replacePictures(markdown, ({ hash, alt, title }) => {
    if (!removed.has(hash)) return `![${alt}](picture:${hash}${title})`;
    count++;
    return "";
  });
  if (count === 0) return { markdown, lost: [...lost] };
  const before = lost.find(({ kind }) => kind === "picture_removed")?.count ?? 0;
  const counted: WordLost[] = [
    ...lost.filter(({ kind }) => kind !== "picture_removed"),
    { kind: "picture_removed", count: before + count },
  ];
  return {
    // The lines the pictures stood on.
    markdown: `${text
      .replace(/^[ \t]+$/gm, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim()}\n`,
    lost: counted.sort((a, b) => WORD_LOST_KINDS.indexOf(a.kind) - WORD_LOST_KINDS.indexOf(b.kind)),
  };
}
