/**
 * The work of a Word import (#564) for its page: the rows of the table and what reading (`reading.ts`) and saving
 * (`saving.ts`) make of them. What a person entered is never lost to a broken connection, an ended session or an import
 * that is gone: a row leaves the table only when the server says that its file was proposed (#621).
 */
import { ROUTES, type SaveWordImportRequest, WORD_IMPORT_LIMITS } from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { callApi, refsQuery } from "../../lib/api";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { isSessionEnded, saveProblem, type WordImportProblem } from "./errors";
import { type OpenImport, readFiles } from "./reading";
import { discardImport, type ImportState, type Wait, waitForServer } from "./requests";
import { type ImportRow, newRow } from "./rows";
import { saveFiles } from "./saving";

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

/** `wait`: before a request is sent again that another one holds up. */
export function useWordImport({ wait = waitForServer }: { readonly wait?: Wait } = {}) {
  const queryClient = useQueryClient();
  const [rows, show] = useState<readonly ImportRow[]>([]);
  const [leftOut, setLeftOut] = useState<readonly string[]>([]);
  const [saving, setSaving] = useState<SaveProgress>();
  const [sent, setSent] = useState<SentImport>();
  const [problem, setProblem] = useState<WordImportProblem>();
  const [importId, setImportId] = useState<string>();
  const open = useRef<OpenImport>(undefined);
  /** The chosen files by row: to be read again when the server has lost them. */
  const files = useRef(new Map<string, File>());
  const queue = useRef<string[]>([]);
  const running = useRef(false);
  const counter = useRef(0);
  /** Until the page is left. */
  const life = useRef<AbortController>(undefined);
  /** Until the reading is stopped, at the latest with the page. */
  const reader = useRef<AbortController>(undefined);
  const isSaving = useRef(false);
  // What the rows are now: the work does not wait for a render, which shows them.
  const current = useRef(rows);
  const update = useCallback((next: (rows: readonly ImportRow[]) => readonly ImportRow[]) => {
    current.current = next(current.current);
    show(current.current);
  }, []);

  useEffect(() => {
    life.current = new AbortController();
    reader.current = new AbortController();
    return () => {
      life.current?.abort();
      reader.current?.abort();
    };
  }, []);

  const change = useCallback(
    (key: string, next: (row: ImportRow) => ImportRow) => {
      update((before) => before.map((row) => (row.key === key ? next(row) : row)));
    },
    [update],
  );

  /** The server has these files no more: they are read again, what was entered stays. */
  const readAgain = useCallback(
    (again: readonly string[]) => {
      queue.current = [...again, ...queue.current.filter((key) => !again.includes(key))];
      update((before) =>
        before.map((row) => {
          if (!again.includes(row.key)) return row;
          const { file: _, problem: __, ...rest } = row;
          return { ...rest, state: "waiting" };
        }),
      );
      setProblem({ key: "wordImport.save.again" });
    },
    [update],
  );

  const readAll = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const { signal } = reader.current as AbortController;
    try {
      await readFiles({
        queue,
        files: files.current,
        open,
        signal,
        wait,
        onOpened: setImportId,
        onReading: (key) => change(key, (row) => ({ ...row, state: "reading" })),
        onRead: (key, file) =>
          change(key, ({ problem: _, ...row }) => ({ ...row, state: "ready", file })),
        onFailed: (key, why) => change(key, (row) => ({ ...row, state: "failed", problem: why })),
        onGone: (key) => {
          open.current = undefined;
          readAgain(
            current.current
              .filter((row) => row.file !== undefined || row.key === key)
              .map((row) => row.key),
          );
        },
        // It goes on when the person is back (`resume`).
        onStopped: (key, why) => {
          change(key, (row) => ({ ...row, state: "waiting" }));
          if (why !== undefined) setProblem(why);
        },
      });
    } finally {
      running.current = false;
    }
  }, [change, readAgain, wait]);

  /** Goes on reading what was stopped; a save does so itself at its end. */
  const resume = useCallback(() => {
    if (queue.current.length === 0 || running.current || isSaving.current) return;
    setProblem(undefined);
    void readAll();
  }, [readAll]);

  /** After the session had ended: when the person comes back to this tab. */
  useEffect(() => {
    globalThis.addEventListener("focus", resume);
    return () => globalThis.removeEventListener("focus", resume);
  }, [resume]);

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
      update((before) => [...before, ...added]);
      setSent(undefined);
      setProblem(undefined);
      void readAll();
    },
    [readAll, update],
  );

  const remove = useCallback(
    (keys: ReadonlySet<string>) => {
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
      update((before) => before.filter(({ key }) => !keys.has(key)));
      setLeftOut([]);
    },
    [update],
  );

  /**
   * Stops reading and deletes the import on the server, when the page is left with files in it. What is being sent becomes a
   * proposal still. The page may stay after all, when a sign-out does not work: then it finds the import gone, as any other.
   */
  const discard = useCallback(() => {
    reader.current?.abort();
    reader.current = new AbortController();
    const id = open.current?.id;
    if (id !== undefined) void discardImport(id, wait);
  }, [wait]);

  /** Takes the files out of the table that are documents of a proposal now. */
  const drop = useCallback(
    (gone: ReadonlySet<string>) => {
      for (const row of current.current)
        if (row.file !== undefined && gone.has(row.file.id)) files.current.delete(row.key);
      update((before) => before.filter(({ file }) => file === undefined || !gone.has(file.id)));
    },
    [update],
  );

  /**
   * Files are not in the import any more. Those that a proposal holds leave the table; the others were not proposed, as far
   * as anybody knows, and are read again. `isAnswered`: this click has proposed something already.
   */
  const compare = useCallback(
    (
      id: string,
      { open: isOpen, files: there, proposals, proposed }: ImportState,
      isAnswered: boolean,
    ) => {
      if (!isOpen) open.current = undefined;
      const isSent = current.current.some(
        ({ file }) => file !== undefined && proposed.has(file.id),
      );
      const lost = current.current.filter(
        ({ file }) => file !== undefined && !proposed.has(file.id) && !there.has(file.id),
      );
      drop(proposed);
      if (lost.length > 0) readAgain(lost.map(({ key }) => key));
      setSent((before) => {
        const sofar = before?.id === id ? before : undefined;
        // What an earlier click sent is no answer to this one.
        if (!isSent) return isOpen || isAnswered ? sofar : undefined;
        return {
          id,
          proposals: [...new Set([...(sofar?.proposals ?? []), ...proposals])],
          unchanged: sofar?.unchanged ?? 0,
        };
      });
    },
    [drop, readAgain],
  );

  const save = useCallback(
    async (request: SaveWordImportRequest) => {
      const id = open.current?.id;
      if (id === undefined) return;
      const { signal } = life.current as AbortController;
      const wanted = new Set(request.files.map(({ file }) => file));
      setProblem(undefined);
      setSaving({ done: 0, count: wanted.size });
      update((before) =>
        before.map((row) => {
          const { problem: _, ...rest } = row;
          return row.file !== undefined && wanted.has(row.file.id) ? rest : row;
        }),
      );
      let ended = false;
      let isAnswered = false;
      isSaving.current = true;
      try {
        await saveFiles({
          id,
          request,
          signal,
          wait,
          onCompared: (state) => compare(id, state, isAnswered),
          onAnswer: (answer, left) => {
            isAnswered ||= answer.proposals.length > 0;
            drop(new Set([...answer.proposals.flatMap((one) => one.files), ...answer.unchanged]));
            const refused = new Map(
              answer.refused.flatMap(({ files: of, error }) =>
                of.map((file) => [file, saveProblem(error)] as const),
              ),
            );
            update((before) =>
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
            setSaving({ done: wanted.size - left, count: wanted.size });
          },
        });
      } catch (error) {
        if (signal.aborted) return;
        ended = isSessionEnded(error);
        setProblem(saveProblem(error));
      } finally {
        isSaving.current = false;
        if (!signal.aborted) {
          setSaving(undefined);
          // What the server lost, once it is done with the rest.
          void readAll();
        }
        // Asking for anything now would only open the sign-in over the table.
        if (!ended) {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
            queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
          ]);
        }
      }
    },
    [queryClient, drop, compare, readAll, update, wait],
  );

  // The server deletes an import with its last file; the next file opens a new one.
  useEffect(() => {
    if (sent !== undefined && rows.every(({ file }) => file === undefined)) {
      const isReading = running.current || queue.current.length > 0;
      if (open.current?.id === sent.id && !isReading) open.current = undefined;
    }
  }, [rows, sent]);

  return {
    rows,
    change,
    add,
    remove,
    discard,
    resume,
    save,
    importId,
    leftOut,
    saving,
    sent,
    problem,
  };
}

export type WordImportWork = ReturnType<typeof useWordImport>;
