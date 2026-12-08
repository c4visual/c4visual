import { randomBytes } from "node:crypto";
import type { FileChanges } from "@c4visual/api-contract";
import type { OverlayFile } from "../model/model-service.ts";
import type { StagedCompile } from "../proposals/proposal-service.ts";

/** An upload between preview and commit or proposal. */
export interface StagedUpload {
  readonly id: string;
  /** The branch it was staged onto (`main`, `scenario/<slug>`, `proposal/<id>`). */
  readonly ref: string;
  /** On a proposal ref: the number of the open proposal on it when staged. */
  readonly proposal?: number | undefined;
  /** Who staged it; only they can commit or propose it. */
  readonly userId: string;
  /**
   * The branch's commit when staged (on a proposal ref its head: the append's `expectedHead`);
   * `null` if the branch did not exist.
   */
  readonly baseCommit: string | null;
  /** The uploaded files that differ from the base: what the commit writes. */
  readonly changes: FileChanges;
  readonly files: readonly OverlayFile[];
  /**
   * The staged compile on `baseCommit` with its "no new errors" gate (ADR-0021), without the
   * tree: its result becomes the cached result of the new commit, so nothing is compiled after
   * staging.
   */
  readonly compiled: StagedCompile;
  /** Epoch milliseconds. */
  readonly expiresAt: number;
}

/**
 * Staged uploads one user keeps at most: the preview of the upload dialog, with room for a second
 * tab and a preview staged again. One more drops that user's own oldest, never another user's.
 */
export const STAGED_UPLOADS_PER_USER = 3;

export interface StagedUploadsOptions {
  /** How long a preview can be committed. */
  readonly ttlMs: number;
  /**
   * Uploads kept at most, over all users. A user over {@link STAGED_UPLOADS_PER_USER} loses their
   * own oldest first; only when more users stage than fit does the oldest of all go.
   */
  readonly capacity: number;
  readonly now?: () => number;
}

/**
 * Staged uploads, in memory: one server process per install (ADR-0001), and a staged upload is
 * neither app data worth keeping nor an architecture fact yet (invariant 1). A restart drops them;
 * the client stages again. Bounded by count (per user and over all users) and lifetime.
 */
export class StagedUploads {
  private readonly uploads = new Map<string, StagedUpload>();
  private readonly ttlMs: number;
  private readonly capacity: number;
  private readonly now: () => number;

  constructor(options: StagedUploadsOptions) {
    this.ttlMs = options.ttlMs;
    this.capacity = options.capacity;
    this.now = options.now ?? Date.now;
  }

  get size(): number {
    this.sweep();
    return this.uploads.size;
  }

  add(upload: Omit<StagedUpload, "id" | "expiresAt">): StagedUpload {
    const staged: StagedUpload = {
      ...upload,
      id: randomBytes(24).toString("base64url"),
      expiresAt: this.now() + this.ttlMs,
    };
    this.keep(staged);
    return staged;
  }

  /** The upload, if it exists, has not expired and was staged by `userId` for `ref`. */
  find(id: string, ref: string, userId: string): StagedUpload | undefined {
    this.sweep();
    const upload = this.uploads.get(id);
    return upload?.ref === ref && upload.userId === userId ? upload : undefined;
  }

  delete(id: string): void {
    this.uploads.delete(id);
  }

  /** Puts a taken upload back (its commit failed unexpectedly), unless it expired meanwhile. */
  restore(upload: StagedUpload): void {
    this.keep(upload);
  }

  private keep(upload: StagedUpload): void {
    this.sweep();
    if (upload.expiresAt <= this.now()) return;
    this.uploads.set(upload.id, upload);
    // A restore retains its original lifetime. It may itself be the oldest preview.
    // The user's own previews go first, so that nobody stages another user's preview away.
    let own = 0;
    for (const candidate of this.uploads.values()) {
      if (candidate.userId === upload.userId) own++;
    }
    for (; own > STAGED_UPLOADS_PER_USER; own--) this.dropOldest(upload.userId);
    while (this.uploads.size > this.capacity) this.dropOldest();
  }

  /** Drops the upload that expires first: of `userId`, or of all users. */
  private dropOldest(userId?: string): void {
    let oldest: StagedUpload | undefined;
    for (const candidate of this.uploads.values()) {
      if (userId !== undefined && candidate.userId !== userId) continue;
      if (!oldest || candidate.expiresAt < oldest.expiresAt) oldest = candidate;
    }
    if (oldest) this.uploads.delete(oldest.id);
  }

  private sweep(): void {
    const now = this.now();
    for (const [id, upload] of this.uploads) {
      if (upload.expiresAt <= now) this.uploads.delete(id);
    }
  }
}
