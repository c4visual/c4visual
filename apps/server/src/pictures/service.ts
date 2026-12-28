import { createHash } from "node:crypto";
import {
  type AdminPicture,
  type InvalidPictureDetails,
  PICTURE_PAGE_SIZE,
  PICTURE_USES_SHOWN,
  type PictureAction,
  type PictureStoreFullDetails,
  type PicturesQuery,
  type PicturesResponse,
  type PictureTooLargeDetails,
  type PictureType,
  type RemovePicturesRequest,
  type RemovePicturesResponse,
  UNUSED_PICTURE_DAYS,
  type UploadedPicture,
} from "@c4visual/api-contract";
import { and, desc, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Principal, Transport } from "../auth/permissions.ts";
import type { Database } from "../db/client.ts";
import { type PICTURE_PURPOSES, pictures, users } from "../db/schema.ts";
import { ApiProblem } from "../errors.ts";
import type { ModelService } from "../model/model-service.ts";
import type { RecordAudit } from "../write/audit.ts";
import { type CleanPicture, cleanPicture, InvalidPicture } from "./clean.ts";

// The store of the texts' pictures (ADR-0049 §6): app data in PostgreSQL, never in git. This service is
// its one writer. Which texts name a picture is read from git each time, so no list can be wrong.

export type PicturePurpose = (typeof PICTURE_PURPOSES)[number];

/** Where failures and writes are logged. Hashes and sizes only. */
interface PictureLog {
  info(object: object, message: string): void;
  error(object: object, message: string): void;
}

/**
 * Whose texts name pictures: every path by the hash of the picture it names, in every current version. Texts that
 * are kept in the database are read through `db`: tidying up asks inside its transaction, under the store's lock.
 */
export type PictureUses = (db: Database) => Promise<ReadonlyMap<string, readonly string[]>>;

/** One kind of text that shows pictures. */
export interface PictureShelf {
  /** Bytes its pictures may take together. */
  readonly maxTotalBytes: number;
  readonly uses: PictureUses;
}

export interface PictureServiceDeps {
  readonly db: Database;
  /** Bytes of one uploaded file, whatever it is for. */
  readonly maxBytes: number;
  readonly shelves: Readonly<Record<PicturePurpose, PictureShelf>>;
  readonly recordAudit: RecordAudit;
  readonly log: PictureLog;
  readonly now?: () => Date;
}

/** A stored picture as it is served, or that it was removed, or that there never was one. */
export type StoredPicture =
  | { readonly state: "stored"; readonly type: PictureType; readonly content: Uint8Array }
  | { readonly state: "removed" }
  | { readonly state: "unknown" };

/** What is known of a picture without its content. */
export interface PictureDescription {
  readonly type: PictureType;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  readonly removed: boolean;
}

/** A picture as `clean.ts` writes it, with the hash of its content. */
export interface CleanedPicture {
  readonly hash: string;
  readonly type: PictureType;
  readonly width: number;
  readonly height: number;
  readonly content: Uint8Array;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Taken by every write, so the total holds with uploads at the same time, and a picture uploaded again
 * while an admin tidies up is either seen as used or stored anew.
 */
const STORE_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('c4v:pictures', 0))`;

/** The documents' texts, as a {@link PictureUses}. */
export function documentPictureUses(models: Pick<ModelService, "pictureUses">): PictureUses {
  return () => models.pictureUses();
}

export class PictureService {
  private readonly db: Database;
  private readonly maxBytes: number;
  private readonly shelves: Readonly<Record<PicturePurpose, PictureShelf>>;
  private readonly recordAudit: RecordAudit;
  private readonly log: PictureLog;
  private readonly now: () => Date;

  constructor(deps: PictureServiceDeps) {
    this.db = deps.db;
    this.maxBytes = deps.maxBytes;
    this.shelves = deps.shelves;
    this.recordAudit = deps.recordAudit;
    this.log = deps.log;
    this.now = deps.now ?? (() => new Date());
  }

  /**
   * Stores the picture in `file` for texts of `purpose` and answers its address. The same content
   * again stores nothing, but counts as an upload; one tidied up comes back.
   */
  async add(
    principal: Pick<Principal, "userId">,
    file: Uint8Array,
    purpose: PicturePurpose = "document",
  ): Promise<UploadedPicture> {
    if (file.length > this.maxBytes) {
      const details: PictureTooLargeDetails = { maxBytes: this.maxBytes };
      throw new ApiProblem("payload_too_large", "The picture is too large", details);
    }
    const { type, width, height, bytes: content } = cleaned(file);
    const hash = createHash("sha256").update(content).digest("hex");
    await this.db.transaction(async (tx) => {
      await tx.execute(STORE_LOCK);
      const picture = { hash, type, width, height, content };
      if (!(await this.store(tx, principal, picture, purpose)))
        throw new ApiProblem("picture_refused", "An admin removed this picture");
    });
    return { hash, type, width, height, bytes: content.length };
  }

  /**
   * Stores pictures that were cleaned before, all or none: `load` reads each by its hash in the same
   * transaction, one at a time. Answers the hashes an admin removed for good, which are left out.
   */
  async addCleaned(
    principal: Pick<Principal, "userId">,
    hashes: readonly string[],
    load: (tx: Database, hash: string) => Promise<CleanedPicture | undefined>,
    purpose: PicturePurpose = "document",
  ): Promise<ReadonlySet<string>> {
    const refused = new Set<string>();
    if (hashes.length === 0) return refused;
    await this.db.transaction(async (tx) => {
      await tx.execute(STORE_LOCK);
      for (const hash of hashes) {
        const picture = await load(tx, hash);
        if (picture !== undefined && !(await this.store(tx, principal, picture, purpose)))
          refused.add(hash);
      }
    });
    return refused;
  }

  /** Which of `hashes` an admin removed for good. */
  async refusedOf(hashes: readonly string[]): Promise<ReadonlySet<string>> {
    if (hashes.length === 0) return new Set();
    const rows = await this.db
      .select({ hash: pictures.hash })
      .from(pictures)
      .where(and(inArray(pictures.hash, [...hashes]), eq(pictures.refused, true)));
    return new Set(rows.map(({ hash }) => hash));
  }

  /**
   * Stores one picture under the store's lock; `false` for one an admin removed for good. A content has one row
   * and so one purpose. The documents come first: they take over what is stored for something else, as if it were
   * new, and nothing takes a stored picture from them.
   */
  private async store(
    tx: Database,
    principal: Pick<Principal, "userId">,
    { hash, type, width, height, content }: CleanedPicture,
    purpose: PicturePurpose,
  ): Promise<boolean> {
    const now = this.now();
    const [known] = await tx
      .select({
        purpose: pictures.purpose,
        removedAt: pictures.removedAt,
        refused: pictures.refused,
      })
      .from(pictures)
      .where(eq(pictures.hash, hash));
    if (known?.refused) return false;
    const stays = known?.purpose === purpose || purpose !== "document";
    if (known !== undefined && known.removedAt === null && stays) {
      await tx.update(pictures).set({ uploadedAt: now }).where(eq(pictures.hash, hash));
      return true;
    }
    const total = await totalOf(tx, purpose);
    const { maxTotalBytes } = this.shelves[purpose];
    if (total.bytes + content.length > maxTotalBytes) {
      const details: PictureStoreFullDetails = { maxTotalBytes };
      throw new ApiProblem("picture_store_full", "The picture store is full", details);
    }
    const values = {
      purpose,
      type,
      width,
      height,
      bytes: content.length,
      content,
      createdAt: now,
      createdBy: principal.userId,
      uploadedAt: now,
      removedAt: null,
    };
    await tx
      .insert(pictures)
      .values({ hash, ...values })
      .onConflictDoUpdate({ target: pictures.hash, set: values });
    return true;
  }

  /** Whether the picture is stored, was removed or never was, without reading its content. */
  async stateOf(hash: string): Promise<StoredPicture["state"]> {
    const [row] = await this.db
      .select({ removedAt: pictures.removedAt })
      .from(pictures)
      .where(eq(pictures.hash, hash));
    if (row === undefined) return "unknown";
    return row.removedAt === null ? "stored" : "removed";
  }

  async read(hash: string): Promise<StoredPicture> {
    const [row] = await this.db
      .select({ type: pictures.type, content: pictures.content })
      .from(pictures)
      .where(eq(pictures.hash, hash));
    if (row === undefined) return { state: "unknown" };
    if (row.content === null) return { state: "removed" };
    return { state: "stored", type: row.type, content: row.content };
  }

  /** The type of each of `hashes` that is stored, and which were removed; the others are unknown. */
  async describe(hashes: readonly string[]): Promise<Map<string, PictureDescription>> {
    const found = new Map<string, PictureDescription>();
    for (let at = 0; at < hashes.length; at += 1000) {
      const rows = await this.db
        .select({
          hash: pictures.hash,
          type: pictures.type,
          width: pictures.width,
          height: pictures.height,
          bytes: pictures.bytes,
          removedAt: pictures.removedAt,
        })
        .from(pictures)
        .where(inArray(pictures.hash, hashes.slice(at, at + 1000)));
      for (const { hash, removedAt, ...picture } of rows)
        found.set(hash, { ...picture, removed: removedAt !== null });
    }
    return found;
  }

  /** One page of a list of the pictures of `purpose` for an admin, newest first, and how full its part is. */
  async list(
    query: PicturesQuery,
    purpose: PicturePurpose = "document",
  ): Promise<PicturesResponse> {
    const [rows, uses, total] = await Promise.all([
      this.db
        .select({
          hash: pictures.hash,
          type: pictures.type,
          width: pictures.width,
          height: pictures.height,
          bytes: pictures.bytes,
          uploadedAt: pictures.uploadedAt,
          uploadedBy: users.displayName,
          removedAt: pictures.removedAt,
          refused: pictures.refused,
        })
        .from(pictures)
        .leftJoin(users, eq(users.id, pictures.createdBy))
        .where(eq(pictures.purpose, purpose))
        .orderBy(
          desc(query.list === "removed" ? pictures.removedAt : pictures.uploadedAt),
          pictures.hash,
        ),
      this.uses(this.db),
      totalOf(this.db, purpose),
    ]);
    const stored = rows.filter(({ removedAt }) => removedAt === null);
    const unused = stored.filter((row) => this.isUnused(row, uses));
    const listed = {
      unused,
      all: stored,
      removed: rows.filter(({ removedAt }) => removedAt !== null),
    }[query.list];
    // A page that is gone, after the last of its pictures was removed, is the last one there is.
    const last = Math.max(1, Math.ceil(listed.length / PICTURE_PAGE_SIZE));
    const page = Math.min(query.page ?? 1, last);
    return {
      pictures: listed
        .slice((page - 1) * PICTURE_PAGE_SIZE, page * PICTURE_PAGE_SIZE)
        .map(({ uploadedAt, removedAt, refused, ...row }): AdminPicture => {
          const files = uses.get(row.hash) ?? [];
          return {
            ...row,
            uploadedAt: uploadedAt.toISOString(),
            uses: files.slice(0, PICTURE_USES_SHOWN),
            useCount: files.length,
            removed: removedAt === null ? null : { at: removedAt.toISOString(), refused },
          };
        }),
      total: listed.length,
      page,
      store: {
        count: total.count,
        bytes: total.bytes,
        maxTotalBytes: this.shelves[purpose].maxTotalBytes,
        maxPictureBytes: this.maxBytes,
        unused: { count: unused.length, bytes: unused.reduce((sum, row) => sum + row.bytes, 0) },
      },
    };
  }

  /**
   * Removes the content of pictures of `purpose`: for good, or those that are unused at this moment; one of
   * another purpose is kept. Each removal is one audit event in the same transaction.
   */
  async remove(
    principal: Principal,
    transport: Transport,
    request: RemovePicturesRequest,
    purpose: PicturePurpose = "document",
  ): Promise<RemovePicturesResponse> {
    const hashes = [...new Set(request.hashes)];
    const forGood = request.mode === "for-good";
    const now = this.now();
    const removed = await this.db.transaction(async (tx) => {
      await tx.execute(STORE_LOCK);
      const rows = await tx
        .select({
          hash: pictures.hash,
          uploadedAt: pictures.uploadedAt,
          removedAt: pictures.removedAt,
          refused: pictures.refused,
        })
        .from(pictures)
        .where(and(inArray(pictures.hash, hashes), eq(pictures.purpose, purpose)));
      const uses = forGood ? undefined : await this.uses(tx);
      const gone = rows
        .filter((row) =>
          uses === undefined
            ? // One tidied up earlier can still be refused from now on.
              !row.refused
            : row.removedAt === null && this.isUnused(row, uses),
        )
        .map(({ hash }) => hash);
      if (gone.length === 0) return gone;
      await tx
        .update(pictures)
        .set({
          content: null,
          // Whose it was is personal data too, and nothing needs it any more.
          createdBy: null,
          removedAt: sql`coalesce(${pictures.removedAt}, ${now.toISOString()}::timestamptz)`,
          ...(forGood ? { refused: true } : {}),
        })
        .where(inArray(pictures.hash, gone));
      for (const hash of gone)
        await this.record(tx, principal, transport, forGood ? "remove" : "remove-unused", hash);
      return gone;
    });
    this.log.info({ pictures: removed.length, mode: request.mode }, "pictures removed");
    const done = new Set(removed);
    return {
      removed: hashes.filter((hash) => done.has(hash)),
      kept: hashes.filter((hash) => !done.has(hash)),
    };
  }

  /** Allows a content of `purpose` removed for good again: it can be uploaded, but is not brought back. */
  async allow(
    principal: Principal,
    transport: Transport,
    hash: string,
    purpose: PicturePurpose = "document",
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx.execute(STORE_LOCK);
      const [row] = await tx
        .select({ refused: pictures.refused })
        .from(pictures)
        .where(
          and(
            eq(pictures.hash, hash),
            eq(pictures.purpose, purpose),
            isNotNull(pictures.removedAt),
          ),
        );
      if (row === undefined) throw new ApiProblem("picture_not_found", "No removed picture");
      if (!row.refused) return;
      await tx.update(pictures).set({ refused: false }).where(eq(pictures.hash, hash));
      await this.record(tx, principal, transport, "allow", hash);
    });
  }

  private isUnused(
    row: { readonly hash: string; readonly uploadedAt: Date },
    uses: ReadonlyMap<string, readonly string[]>,
  ): boolean {
    return (
      !uses.has(row.hash) &&
      this.now().getTime() - row.uploadedAt.getTime() >= UNUSED_PICTURE_DAYS * DAY_MS
    );
  }

  /**
   * The files that name each picture, of every kind of text: a picture is stored once, so one that any text
   * shows is in use, whatever its purpose.
   */
  private async uses(db: Database): Promise<ReadonlyMap<string, readonly string[]>> {
    const all = await Promise.all(Object.values(this.shelves).map((shelf) => shelf.uses(db)));
    const [only] = all;
    if (all.length === 1 && only !== undefined) return only;
    const merged = new Map<string, string[]>();
    for (const uses of all)
      for (const [hash, files] of uses) merged.set(hash, [...(merged.get(hash) ?? []), ...files]);
    return merged;
  }

  private async record(
    tx: Database,
    principal: Principal,
    transport: Transport,
    action: PictureAction,
    hash: string,
  ): Promise<void> {
    const actor = { userId: principal.userId, tokenId: principal.tokenId ?? null, transport };
    try {
      await this.recordAudit({ type: "picture", actor, action, hash }, tx);
    } catch (error) {
      this.log.error({ err: error, auditType: "picture", action }, "audit record failed");
    }
  }
}

function cleaned(file: Uint8Array): CleanPicture {
  try {
    return cleanPicture(file);
  } catch (error) {
    if (!(error instanceof InvalidPicture)) throw error;
    const details: InvalidPictureDetails = { reason: error.reason };
    throw new ApiProblem("invalid_picture", error.message, details);
  }
}

/** How many pictures of `purpose` are stored, and what they take together. */
async function totalOf(db: Database, purpose: PicturePurpose) {
  const [total] = await db
    .select({
      count: sql<number>`count(*)`.mapWith(Number),
      bytes: sql<number>`coalesce(sum(${pictures.bytes}), 0)`.mapWith(Number),
    })
    .from(pictures)
    .where(and(eq(pictures.purpose, purpose), isNull(pictures.removedAt)));
  return total ?? { count: 0, bytes: 0 };
}
