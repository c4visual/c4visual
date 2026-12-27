/**
 * The work of a Word import (#564): it opens an import with the first file, reads one file after the other, because the
 * server reads one at a time, and sends the documents in as many requests as the server needs.
 */
import {
  ROUTES,
  type SaveWordImportRequest,
  type SaveWordImportResponse,
  WORD_IMPORT_LIMITS,
  type WritableRef,
} from "@c4visual/api-contract";
import type { OrgKey } from "@c4visual/model";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiRequestError, callApi, refsQuery } from "../../lib/api";
import { PROPOSALS_QUERY_KEY } from "../proposals/queries";
import { toBase64 } from "../upload/files";
import { isImportGone, readProblem, saveProblem, type WordImportProblem } from "./errors";
import { type ImportRow, newRow } from "./rows";

/** How long to wait before a file is sent again while other people's are being read. */
const BUSY_RETRY_MS = 2_000;
const BUSY_RETRIES = 30;

/** What was sent of this page's import so far. */
export interface SentImport {
  readonly id: string;
  readonly proposals: SaveWordImportResponse["proposals"];
  readonly unchanged: number;
}

export interface SaveProgress {
  readonly done: number;
  readonly count: number;
}

/** Waits, or fails once the page is left. */
async function wait(signal: AbortSignal, ms: number): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    });
  });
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
  const id = useRef<string>(undefined);
  const queue = useRef<{ key: string; file: File }[]>([]);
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

  const readAll = useCallback(async () => {
    if (running.current) return;
    running.current = true;
    const { signal } = life.current as AbortController;
    try {
      for (let next = queue.current.shift(); next !== undefined; next = queue.current.shift()) {
        const { key, file } = next;
        change(key, (row) => ({ ...row, state: "reading" }));
        try {
          if (id.current === undefined) {
            const opened = await callApi(ROUTES.createWordImport, { signal });
            id.current = opened.id;
            setImportId(opened.id);
          }
          const data = toBase64(new Uint8Array(await file.arrayBuffer()));
          const name = file.name.slice(-WORD_IMPORT_LIMITS.fileName);
          const params = { id: id.current };
          for (let attempt = 0; ; attempt++) {
            try {
              const read = await callApi(ROUTES.addWordImportFile, {
                params,
                body: { name, data },
                signal,
              });
              // Taken out of the table while it was read.
              if (!current.current.some((row) => row.key === key)) {
                void callApi(ROUTES.removeWordImportFile, {
                  params: { ...params, file: read.id },
                }).catch(() => {});
              }
              change(key, ({ problem: _, ...row }) => ({ ...row, state: "ready", file: read }));
              break;
            } catch (error) {
              const others =
                error instanceof ApiRequestError && error.code === "service_unavailable";
              if (!others || attempt >= BUSY_RETRIES) throw error;
              await wait(signal, retryMs);
            }
          }
        } catch (error) {
          if (signal.aborted) return;
          change(key, (row) => ({ ...row, state: "failed", problem: readProblem(error) }));
        }
      }
    } finally {
      running.current = false;
    }
  }, [change, retryMs]);

  /** Adds files, at most as many as an import may hold. */
  const add = useCallback(
    (files: readonly File[], department: OrgKey | "") => {
      const room = WORD_IMPORT_LIMITS.files - current.current.length;
      const taken = files.slice(0, Math.max(0, room));
      setLeftOut(files.slice(taken.length).map(({ name }) => name));
      const added = taken.map((file) => {
        counter.current += 1;
        const key = `file-${counter.current}`;
        queue.current.push({ key, file });
        return newRow(key, file.name, department);
      });
      setRows((before) => [...before, ...added]);
      setSent(undefined);
      void readAll();
    },
    [readAll],
  );

  const remove = useCallback((keys: ReadonlySet<string>) => {
    queue.current = queue.current.filter(({ key }) => !keys.has(key));
    for (const row of current.current) {
      if (!keys.has(row.key) || row.file === undefined || id.current === undefined) continue;
      // Gone from the table at once; the server deletes the rest with the import.
      void callApi(ROUTES.removeWordImportFile, {
        params: { id: id.current, file: row.file.id },
      }).catch(() => {});
    }
    setRows((before) => before.filter(({ key }) => !keys.has(key)));
    setLeftOut([]);
  }, []);

  /** Deletes the import on the server, when the page is left with files in it. */
  const discard = useCallback(() => {
    if (id.current === undefined) return;
    void callApi(ROUTES.discardWordImport, { params: { id: id.current } }).catch(() => {});
    id.current = undefined;
  }, []);

  const save = useCallback(
    async (request: Omit<SaveWordImportRequest, "target"> & { readonly target: WritableRef }) => {
      const wordImport = id.current;
      if (wordImport === undefined) return;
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
      const saved = new Set<string>();
      let files = request.files;
      try {
        while (files.length > 0) {
          const answer = await callApi(ROUTES.saveWordImport, {
            params: { id: wordImport },
            body: { ...request, files },
            signal,
          });
          const gone = new Set([
            ...answer.proposals.flatMap((proposal) => proposal.files),
            ...answer.unchanged,
          ]);
          for (const file of gone) saved.add(file);
          const refused = new Map(
            answer.refused.flatMap(({ files: of, error }) =>
              of.map((file) => [file, saveProblem(error)] as const),
            ),
          );
          setRows((before) =>
            before
              .filter(({ file }) => file === undefined || !gone.has(file.id))
              .map((row) => {
                const why = row.file && refused.get(row.file.id);
                return why === undefined ? row : { ...row, problem: why };
              }),
          );
          setSent((before) => ({
            id: wordImport,
            proposals: [
              ...(before?.id === wordImport ? before.proposals : []),
              ...answer.proposals,
            ],
            unchanged: (before?.id === wordImport ? before.unchanged : 0) + answer.unchanged.length,
          }));
          const waiting = new Set(answer.waiting);
          // Each request gets at least one step done; one that does not would never end.
          if (waiting.size >= files.length) throw new Error("the import does not get on");
          files = files.filter(({ file }) => waiting.has(file));
          setSaving({ done: wanted.size - files.length, count: wanted.size });
        }
      } catch (error) {
        if (signal.aborted) return;
        setProblem(isImportGone(error) ? readProblem(error) : saveProblem(error));
      } finally {
        if (!signal.aborted) setSaving(undefined);
        // The import went with its last file.
        if (current.current.every(({ file }) => file === undefined || saved.has(file.id))) {
          id.current = undefined;
        }
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY }),
          queryClient.invalidateQueries({ queryKey: refsQuery.queryKey }),
        ]);
      }
    },
    [queryClient],
  );

  return { rows, change, add, remove, discard, save, importId, leftOut, saving, sent, problem };
}

export type WordImportWork = ReturnType<typeof useWordImport>;
