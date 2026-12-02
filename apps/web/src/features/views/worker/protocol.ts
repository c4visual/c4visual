/**
 * Messages between the page and the view worker. The worker keeps the compiled data of the
 * commits it was sent (`load`), so a `derive` only carries its request. Messages are plain JSON
 * (structured clone) and never have a `cmd` field: elkjs' bundled build, loaded inside the worker,
 * answers messages with one (see `view.worker.ts`).
 */
import type { Locale } from "@c4visual/i18n";
import type { ViewChanges, ViewErrorCode, ViewGraph, ViewRequest } from "@c4visual/views";
import type { DeriveInput } from "./derive";

/** Page → worker. */
export type ViewWorkerRequest =
  /** The compiled data of a commit; later `derive` messages name the commit. */
  | { readonly type: "load"; readonly commit: string; readonly input: DeriveInput }
  /**
   * Derive and lay out one view of a loaded commit; answered with the same `id`. `changes` (the
   * change overlay of the landscape, the process journey and the Stammdaten map; `ViewChanges`:
   * a diff, its base model and the base's step order) travels with each request: it is
   * needed only while "Änderungen zeigen" is on, and its copy costs little beside the layout.
   * `locale`: the page's language; the layout sizes generated labels by their text in it.
   * `deriveOnly`: the graph without its layout, for a page that reads only its data.
   * `width`, `height`: the canvas the diagram is drawn in (the capability map fills it).
   */
  | {
      readonly type: "derive";
      readonly id: number;
      readonly commit: string;
      readonly request: ViewRequest;
      readonly changes?: ViewChanges;
      readonly locale?: Locale;
      readonly deriveOnly?: true;
      readonly width?: number;
      readonly height?: number;
    };

/** Why a derivation failed: a `ViewRequestError` code, an unknown commit, or anything else. */
export type ViewWorkerErrorCode = ViewErrorCode | "notLoaded" | "failed";

export interface ViewWorkerError {
  readonly code: ViewWorkerErrorCode;
  readonly message: string;
  /** The focus of a `ViewRequestError`. */
  readonly focus?: string;
}

/** Worker → page. */
export type ViewWorkerResponse =
  | { readonly type: "graph"; readonly id: number; readonly graph: ViewGraph }
  | { readonly type: "error"; readonly id: number; readonly error: ViewWorkerError };

/** How many commits the worker keeps (the current ref and the one switched from). */
export const WORKER_COMMITS = 2;
