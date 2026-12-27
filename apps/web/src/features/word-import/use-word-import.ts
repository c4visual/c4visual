/**
 * The work of a Word import (#564): it opens an import with the first file, reads one file after the other, because the
 * server reads one at a time, and sends the documents in as many requests as the server needs. What a person entered
 * in the table is never lost to a broken connection, an ended session or an import whose time was over.
 */
import {
  ROUTES,
  type SaveWordImportRequest,
  type SaveWordImportResponse,
  WORD_IMPORT_LIMITS,
  type WordImportFileText,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError, callApi, refsQuery } from "../../lib/api";
import { listEveryProposal, PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { toBase64 } from "../upload/files";
import {
  isAnswerLost,
  isImportGone,
  isSessionEnded,
  readProblem,
  saveProblem,
  type WordImportProblem,
} from "./errors";
import { type ImportRow, newRow } from "./rows";

/** How long to wait before a request is sent again that another one holds up. */
const BUSY_RETRY_MS = 2_000;
const BUSY_RETRIES = 30;

/** What was sent of this page's import so far. */
export interface SentImport {
  readonly id: string;
  /** Their numbers; files that are sent later may join one that is there. */
  readonly proposals: readonly number[];
  readonly unchanged: number;
}

export interface SaveProgress {
  readonly done: number;
  readonly count: number;
}

/** Waits, or fails once the page is left. */
async function wait(ms: number, signal?: AbortSignal): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
}

const hasCode = (error: unknown, code: string) =>
  error instanceof ApiRequestError && error.code === code;

/** Deletes an import, also one the server still works on; nobody waits for it. */
async function discardImport(id: string, retryMs: number): Promise<void> {
  for (let attempt = 0; attempt < BUSY_RETRIES; attempt++) {
    try {
      await callApi(ROUTES.discardWordImport, { params: { id } });
      return;
    } catch (error) {
      if (!hasCode(error, "conflict")) return;
      await wait(retryMs);
    }
  }
}

export function useWordImport(options: { readonly retryMs?: number } = {}) {
  const retryMs = options.retryMs ?? BUSY_RETRY_MS;
  const queryClient = useQueryClient();
  const [rows, setRows] = useState<readonly ImportRow[]>([]);
  const [leftOut, setLeftOut] = useState<readonly string[]>([]);
  const [saving, setSaving] = useState<SaveProgress>();
  const [sent, setSent] = useState<SentImport>();
  const [problem, setProblem] = useState<WordImportProblem>();
  const [importId, setImportId] = useState<string>();
  /** The open import, and until when the server keeps it. */
  const open = useRef<{ readonly id: string; readonly expiresAt: number }>(undefined);
  /** The chosen files by row: to be read again when the server has lost them. */
  const files = useRef(new Map<string, File>());
  const queue = useRef<string[]>([]);
  const running = useRef(false);
  const counter = useRef(0);
  const life = useRef<AbortController>(undefined);
  // The ref mirrors the rows for the work that outlives a render.
  const current = useRef(rows);
  current.current = rows;

  useEffect(() => {
    life.current = new AbortController();
    return () => life.current?.abort();
  }, []);

  const change = useCallback((key: string, next: (row: ImportRow) => ImportRow) => {
    setRows((before) => before.map((row) => (row.key === key ? next(row) : row)));
  }, []);

  /** The server has nothing of the import any more: its files are read again, what was entered stays. */
  const startOver = useCallback((also: readonly string[] = []) => {
    open.current = undefined;
    const again = current.current
      .filter((row) => row.file !== undefined || also.includes(row.key))
      .map(({ key }) => key);
    queue.current = [...again, ...queue.current.filter((key) => !again.includes(key))];
    setRows((before) =>
      before.map((row) => {
        if (!again.includes(row.key)) return row;
        const { file: _, problem: __, ...rest } = row;
        return { ...rest, state: "waiting" };
      }),
    );
    setProblem({ key: "wordImport.save.again" });
  }, []);

  /** Reads one file into the import, opening one when there is none. */
  const readOne = useCallback(
    async (file: File, signal: AbortSignal): Promise<WordImportFileText> => {
      if (open.current === undefined) {
        const { id, expiresAt } = await callApi(ROUTES.createWordImport, { signal });
        open.current = { id, expiresAt: Date.parse(expiresAt) };
        setImportId(id);
      }
      const { id } = open.current;
      const data = toBase64(new Uint8Array(await file.arrayBuffer()));
      const name = file.name.slice(-WORD_IMPORT_LIMITS.fileName);
      for (let attempt = 0; ; attempt++) {
        try {
          return await callApi(ROUTES.addWordImportFile, {
            params: { id },
            body: { name, data },
            signal,
          });
        } catch (error) {
          // Someone else's file is being read.
          if (!hasCode(error, "service_unavailable") || attempt >= BUSY_RETRIES) throw error;
          await wait(retryMs, signal);
        }
      }
    },
    [retryMs],
  );

  const readAll = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const { signal } = life.current as AbortController;
    let startedOver = false;
    try {
      for (let key = queue.current.shift(); key !== undefined; key = queue.current.shift()) {
        const row = key;
        const file = files.current.get(row);
        if (file === undefined) continue;
        if (file.size === 0) {
          change(row, (before) => ({
            ...before,
            state: "failed",
            problem: { key: "wordImport.errors.damaged" },
          }));
          continue;
        }
        change(row, (before) => ({ ...before, state: "reading" }));
        const before = open.current?.id;
        try {
          const read = await readOne(file, signal);
          // Taken out of the table while it was read.
          if (!files.current.has(row)) {
            const id = open.current?.id;
            if (id !== undefined) {
              void callApi(ROUTES.removeWordImportFile, { params: { id, file: read.id } }).catch(
                () => {},
              );
            }
          }
          change(row, ({ problem: _, ...rest }) => ({ ...rest, state: "ready", file: read }));
        } catch (error) {
          if (signal.aborted) return;
          if (isSessionEnded(error)) {
            // It goes on when the person is back (`resume`).
            queue.current.unshift(row);
            change(row, (rest) => ({ ...rest, state: "waiting" }));
            setProblem(saveProblem(error));
            return;
          }
          // Its time was over, or three newer ones took its place.
          if (isImportGone(error) && before !== undefined && !startedOver) {
            startedOver = true;
            startOver([row]);
            continue;
          }
          change(row, (rest) => ({ ...rest, state: "failed", problem: readProblem(error) }));
        }
      }
    } finally {
      running.current = false;
    }
  }, [change, readOne, startOver]);

  /** Goes on reading after the session had ended, when the person comes back to this tab. */
  useEffect(() => {
    const resume = () => {
      if (queue.current.length === 0 || running.current) return;
      setProblem(undefined);
      void readAll();
    };
    globalThis.addEventListener("focus", resume);
    return () => globalThis.removeEventListener("focus", resume);
  }, [readAll]);

  /** Adds files, at most as many as an import may hold. */
  const add = useCallback(
    (chosen: readonly File[], department: OrgKey | "") => {
      const room = WORD_IMPORT_LIMITS.files - current.current.length;
      const taken = chosen.slice(0, Math.max(0, room));
      setLeftOut(chosen.slice(taken.length).map(({ name }) => name));
      const added = taken.map((file) => {
        counter.current += 1;
        const key = `file-${counter.current}`;
        files.current.set(key, file);
        queue.current.push(key);
        return newRow(key, file.name, department);
      });
      setRows((before) => [...before, ...added]);
      setSent(undefined);
      setProblem(undefined);
      void readAll();
    },
    [readAll],
  );

  const remove = useCallback((keys: ReadonlySet<string>) => {
    queue.current = queue.current.filter((key) => !keys.has(key));
    const id = open.current?.id;
    for (const row of current.current) {
      if (!keys.has(row.key)) continue;
      files.current.delete(row.key);
      if (row.file === undefined || id === undefined) continue;
      // Gone from the table at once; what the server keeps goes with the import.
      void callApi(ROUTES.removeWordImportFile, { params: { id, file: row.file.id } }).catch(
        () => {},
      );
    }
    setRows((before) => before.filter(({ key }) => !keys.has(key)));
    setLeftOut([]);
  }, []);

  /** Deletes the import on the server, when the page is left with files in it. */
  const discard = useCallback(() => {
    const id = open.current?.id;
    open.current = undefined;
    if (id !== undefined) void discardImport(id, retryMs);
  }, [retryMs]);

  /** Takes the files out of the table that are documents of a proposal now. */
  const drop = useCallback((gone: ReadonlySet<string>) => {
    for (const row of current.current)
      if (row.file !== undefined && gone.has(row.file.id)) files.current.delete(row.key);
    setRows((before) => before.filter(({ file }) => file === undefined || !gone.has(file.id)));
  }, []);

  /**
   * After an answer that was lost, or one that says a file is not in the import: what is not there any more was
   * proposed. Answers the files that are still there; `undefined` when the import is gone and is read again.
   */
  const reconcile = useCallback(
    async (
      wanted: ReadonlySet<string>,
      signal: AbortSignal,
    ): Promise<ReadonlySet<string> | undefined> => {
      const { id, expiresAt } = open.current as { id: string; expiresAt: number };
      const { proposals } = await listEveryProposal({ import: id }, signal);
      const numbers = proposals.map(({ number }) => number);
      let left: ReadonlySet<string>;
      try {
        const there = await callApi(ROUTES.wordImport, { params: { id }, signal });
        left = new Set(there.files.map((file) => file.id));
      } catch (error) {
        if (!isImportGone(error)) throw error;
        // An import goes with its last file, or when its time is over: then nothing of it was sent just now.
        if (numbers.length === 0 || Date.now() >= expiresAt) {
          startOver();
          void readAll();
          return undefined;
        }
        left = new Set();
      }
      drop(new Set([...wanted].filter((file) => !left.has(file))));
      setSent((before) => ({ id, proposals: numbers, unchanged: before?.unchanged ?? 0 }));
      return left;
    },
    [drop, readAll, startOver],
  );

  const save = useCallback(
    async (request: SaveWordImportRequest) => {
      const id = open.current?.id;
      if (id === undefined) return;
      const { signal } = life.current as AbortController;
      const wanted = new Set(request.files.map(({ file }) => file));
      setProblem(undefined);
      setSaving({ done: 0, count: wanted.size });
      setRows((before) =>
        before.map((row) => {
          const { problem: _, ...rest } = row;
          return row.file !== undefined && wanted.has(row.file.id) ? rest : row;
        }),
      );
      let left = request.files;
      let ended = false;
      let reconciled = false;
      let held = 0;
      /** One request; `undefined` when it has to be sent again, with what is `left` then. */
      const step = async (): Promise<SaveWordImportResponse | undefined> => {
        try {
          return await callApi(ROUTES.saveWordImport, {
            params: { id },
            body: { ...request, files: left },
            signal,
          });
        } catch (error) {
          // The server still works on a request whose answer was lost.
          if (hasCode(error, "conflict") && held < BUSY_RETRIES) {
            held += 1;
            await wait(retryMs, signal);
            return undefined;
          }
          if (reconciled || !(isImportGone(error) || isAnswerLost(error))) throw error;
          const there = await reconcile(wanted, signal).catch(() => {
            throw error;
          });
          reconciled = true;
          left = there === undefined ? [] : left.filter(({ file }) => there.has(file));
          return undefined;
        }
      };
      try {
        while (left.length > 0) {
          const answer = await step();
          if (answer === undefined) continue;
          drop(new Set([...answer.proposals.flatMap((one) => one.files), ...answer.unchanged]));
          const refused = new Map(
            answer.refused.flatMap(({ files: of, error }) =>
              of.map((file) => [file, saveProblem(error)] as const),
            ),
          );
          setRows((before) =>
            before.map((row) => {
              const why = row.file && refused.get(row.file.id);
              return why === undefined ? row : { ...row, problem: why };
            }),
          );
          setSent((before) => {
            const sofar = before?.id === id ? before : { proposals: [], unchanged: 0 };
            return {
              id,
              proposals: [
                ...new Set([...sofar.proposals, ...answer.proposals.map(({ number }) => number)]),
              ],
              unchanged: sofar.unchanged + answer.unchanged.length,
            };
          });
          const waiting = new Set(answer.waiting);
          // Each request gets at least one step done; one that does not would never end.
          if (waiting.size >= left.length) throw new Error("the import does not get on");
          left = left.filter(({ file }) => waiting.has(file));
          setSaving({ done: wanted.size - left.length, count: wanted.size });
        }
        // What the lost answer would have said is known only now.
        if (reconciled && open.current !== undefined) await reconcile(wanted, signal);
      } catch (error) {
        if (signal.aborted) return;
        ended = isSessionEnded(error);
        setProblem(saveProblem(error));
      } finally {
        if (!signal.aborted) setSaving(undefined);
        // Asking for anything now would only open the sign-in over the table.
        if (!ended) {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
            queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
          ]);
        }
      }
    },
    [queryClient, drop, reconcile, retryMs],
  );

  // The server deletes an import with its last file; the next file opens a new one.
  useEffect(() => {
    if (sent !== undefined && rows.every(({ file }) => file === undefined)) {
      if (open.current?.id === sent.id && queue.current.length === 0) open.current = undefined;
    }
  }, [rows, sent]);

  return { rows, change, add, remove, discard, save, importId, leftOut, saving, sent, problem };
}

export type WordImportWork = ReturnType<typeof useWordImport>;
