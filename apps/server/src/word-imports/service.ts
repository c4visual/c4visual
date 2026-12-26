import {
  type InvalidWordFileDetails,
  type PayloadTooLargeDetails,
  type PictureType,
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
import { picturesOf, replacePictures } from "@c4visual/model";
import { and, asc, desc, eq, inArray, lte, notInArray, sql } from "drizzle-orm";
import type { Principal } from "../auth/permissions.ts";
import type { PicturesConfig, UploadConfig } from "../config.ts";
import type { Database } from "../db/client.ts";
import { wordImportFiles, wordImportPictures, wordImports } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { PictureService } from "../pictures/service.ts";
import type { ReadWordFunction } from "../write/import-reader.ts";

// Word files on their way to becoming documents (ADR-0049): working data of one person, in PostgreSQL until
// it is saved, discarded or over. Nothing of it reaches git or the picture store before `save`.

const HOUR_MS = 60 * 60_000;

/** How often imports whose time is over are deleted. */
export const WORD_IMPORT_PRUNE_INTERVAL_MS = HOUR_MS / 2;

/** An hour less than promised, so that the next prune is still within the promise. */
const LIFETIME_MS = (WORD_IMPORT_LIMITS.hours - 1) * HOUR_MS;

/** The longest text of one document (ADR-0049 §5). */
const MAX_TEXT_BYTES = 1024 * 1024;

type Person = Pick<Principal, "userId">;

/** `WORD_IMPORT_LIMITS`, which tests make small. */
export type WordImportLimits = Readonly<Record<"files" | "bytes" | "totalBytes" | "open", number>>;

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

const notFound = () => new ApiProblem("word_import_not_found", "No such import");

const pictureColumns = {
  hash: wordImportPictures.hash,
  type: wordImportPictures.type,
  width: wordImportPictures.width,
  height: wordImportPictures.height,
  bytes: wordImportPictures.bytes,
};

export class WordImportService {
  private readonly db: Database;
  private readonly deps: WordImportServiceDeps;
  private readonly limits: WordImportLimits;
  private readonly now: () => Date;
  /** Imports being saved: neither a prune nor a second save touches them. One process per install. */
  private readonly saving = new Set<string>();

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
      const older = await tx
        .select({ id: wordImports.id })
        .from(wordImports)
        .where(eq(wordImports.createdBy, person.userId))
        .orderBy(desc(wordImports.createdAt), desc(wordImports.id));
      const dropped = older
        .map(({ id }) => id)
        .filter((id) => id !== created.id && !this.saving.has(id))
        .slice(this.limits.open - 1);
      if (dropped.length > 0) await tx.delete(wordImports).where(inArray(wordImports.id, dropped));
      return {
        id: created.id,
        createdAt: createdAt.toISOString(),
        expiresAt: expiresAt.toISOString(),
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
    await this.requireRoom(this.db, await this.find(person, id), file.data.byteLength);
    const read = await this.read(file.data);
    const refused = await this.deps.pictures.refusedOf(read.pictures.map(({ hash }) => hash));
    const text = withoutPictures(read, refused);
    if (text.markdown.trim() === "") throw invalidWordFile("empty", "Nothing is left of the text");
    const pictures = read.pictures.filter(({ hash }) => !refused.has(hash));

    return this.db.transaction(async (tx) => {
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
      await this.requireRoom(tx, found, bytes);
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

  /** Deletes the import with everything in it. */
  async discard(person: Person, id: string): Promise<void> {
    await this.find(person, id);
    if (this.saving.has(id)) throw new ApiProblem("conflict", "The import is being saved");
    await this.db.delete(wordImports).where(eq(wordImports.id, id));
  }

  /**
   * Saves the import: its pictures enter the picture store, all or none, then `write` gets the texts and
   * makes documents of them, then everything of the import is deleted. A picture that an admin removed for good
   * since the file was read is left out and listed. When `write` fails the import stays, to be saved again;
   * the pictures stay in the store too, because `write` may have named some, and an admin finds the
   * others under "unused".
   *
   * @throws ApiProblem `word_import_not_found`, `conflict` while it is being saved, `picture_store_full`;
   *   whatever `write` throws
   */
  async save<T>(
    person: Person,
    id: string,
    write: (files: readonly WordImportFileText[]) => Promise<T>,
  ): Promise<T> {
    if (this.saving.has(id)) {
      await this.find(person, id);
      throw new ApiProblem("conflict", "The import is being saved");
    }
    this.saving.add(id);
    try {
      await this.find(person, id);
      const files = await this.texts(id);
      const hashes = [
        ...new Set(files.flatMap(({ pictures }) => pictures.map(({ hash }) => hash))),
      ];
      const refused = await this.deps.pictures.addCleaned(person, hashes, async (tx, hash) => {
        const [picture] = await tx
          .select({ ...pictureColumns, content: wordImportPictures.content })
          .from(wordImportPictures)
          .where(and(eq(wordImportPictures.import, id), eq(wordImportPictures.hash, hash)));
        return picture;
      });
      const written = await write(
        files.map((file) => ({
          ...file,
          ...withoutPictures(file, refused),
          pictures: file.pictures.filter(({ hash }) => !refused.has(hash)),
        })),
      );
      await this.db.delete(wordImports).where(eq(wordImports.id, id));
      return written;
    } finally {
      this.saving.delete(id);
    }
  }

  /** Deletes the imports whose time is over; answers how many. */
  async prune(): Promise<number> {
    const saving = [...this.saving];
    const gone = await this.db
      .delete(wordImports)
      .where(
        and(
          lte(wordImports.expiresAt, this.now()),
          saving.length === 0 ? undefined : notInArray(wordImports.id, saving),
        ),
      )
      .returning({ id: wordImports.id });
    return gone.length;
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
    { id, bytes }: { readonly id: string; readonly bytes: number },
    added: number,
  ): Promise<void> {
    const full = (limit: WordImportFullDetails["limit"], max: number) => {
      const details: WordImportFullDetails = { limit, max };
      return new ApiProblem("word_import_full", "The import takes no more", details);
    };
    const { files, bytes: maxBytes, totalBytes } = this.limits;
    if ((await db.$count(wordImportFiles, eq(wordImportFiles.import, id))) >= files)
      throw full("files", files);
    if (bytes + added > maxBytes) throw full("bytes", maxBytes);
    const [all] = await db
      .select({ bytes: sql<number>`coalesce(sum(${wordImports.bytes}), 0)`.mapWith(Number) })
      .from(wordImports);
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
          maxTextBytes: MAX_TEXT_BYTES,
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
      pictures: picturesOf(row.markdown).flatMap((hash) => known.get(hash) ?? []),
    }));
  }
}

function invalidWordFile(reason: InvalidWordFileDetails["reason"], message: string): ApiProblem {
  const details: InvalidWordFileDetails = { reason };
  return new ApiProblem("invalid_word_file", message, details);
}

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
