/**
 * Coalescing of working-copy changes: the updates that arrive while the worker waits or compiles
 * become one `CompilerChange`, with the last write of each path winning.
 */
import type { CompilerChange } from "@c4visual/engine";
import type { DocumentList } from "@c4visual/model";
import type { WorkingCopyChange } from "./protocol";

/** Paths both upserted and deleted by one change (the engine refuses such a change). */
export function conflictingPaths(change: WorkingCopyChange): string[] {
  const upserted = new Set((change.upsert ?? []).map(([path]) => path));
  return [...new Set(change.delete ?? [])].filter((path) => upserted.has(path)).sort();
}

/** Changes in arrival order, folded: path → its last content, or `null` once deleted. */
export class PendingChanges {
  readonly #files = new Map<string, string | null>();
  /** The last list of documents a change brought. */
  #documents: DocumentList | undefined;

  /** Adds a change that `conflictingPaths` accepted. */
  add(change: WorkingCopyChange): void {
    for (const path of change.delete ?? []) this.#files.set(path, null);
    for (const [path, content] of change.upsert ?? []) this.#files.set(path, content);
    this.#documents = change.documents ?? this.#documents;
  }

  /** The folded change: an upsert per path last written, a delete per path last deleted, the last list. */
  toCompilerChange(): CompilerChange {
    const upsert: [string, string][] = [];
    const deleted: string[] = [];
    for (const [path, content] of this.#files) {
      if (content === null) deleted.push(path);
      else upsert.push([path, content]);
    }
    return {
      upsert,
      delete: deleted,
      ...(this.#documents === undefined ? {} : { documents: this.#documents }),
    };
  }
}
