/** What reading and saving a Word import have in common: the wait between two tries, and what an import holds. */
import { ROUTES } from "@c4visual/api-contract";
import { ApiRequestError, callApi } from "../../lib/api";
import { isImportGone } from "./errors";

/** How often a request is sent again that another one holds up. */
export const BUSY_RETRIES = 30;

const BUSY_RETRY_MS = 2_000;

/** Waits before a request is sent again; fails once the page is left. */
export type Wait = (signal?: AbortSignal) => Promise<void>;

export const waitForServer: Wait = (signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, BUSY_RETRY_MS);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });

export const hasCode = (error: unknown, code: string) =>
  error instanceof ApiRequestError && error.code === code;

/** Deletes an import, also one the server still works on; nobody waits for it. */
export async function discardImport(id: string, wait: Wait): Promise<void> {
  for (let attempt = 0; attempt < BUSY_RETRIES; attempt++) {
    try {
      await callApi(ROUTES.discardWordImport, { params: { id } });
      return;
    } catch (error) {
      if (!hasCode(error, "conflict")) return;
      await wait();
    }
  }
}

/** Where the files of an import are, as the server says it. */
export interface ImportState {
  /** Whether the import is still there; it also goes with its time, or for a newer one. */
  readonly open: boolean;
  /** The files that are still in it. */
  readonly files: ReadonlySet<string>;
  /** The numbers of its proposals, and the files they hold. */
  readonly proposals: readonly number[];
  readonly proposed: ReadonlySet<string>;
}

export async function importState(id: string, signal: AbortSignal): Promise<ImportState> {
  const { proposals } = await callApi(ROUTES.wordImportProposals, { params: { id }, signal });
  const there = await callApi(ROUTES.wordImport, { params: { id }, signal }).catch(
    (error: unknown) => {
      if (isImportGone(error)) return undefined;
      throw error;
    },
  );
  return {
    open: there !== undefined,
    files: new Set(there?.files.map((file) => file.id)),
    proposals: proposals.map(({ number }) => number),
    proposed: new Set(proposals.flatMap(({ files }) => files)),
  };
}
