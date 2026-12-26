/**
 * `useWorkingCopy`: the live compile of a working copy for the DSL editor and the process editor.
 * One worker per mounted hook (one working copy); it stops on unmount.
 */
import type { Audience } from "@c4visual/api-contract";
import { diagnosticTexts } from "@c4visual/diagnostic-text";
import type { CompileResult } from "@c4visual/engine";
import type { DocumentList, EditOperation, FileSet } from "@c4visual/model";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale } from "../../i18n/use-locale";
import {
  createWorkingCopyClient,
  type LanguageServerListener,
  type WorkerFactory,
  type WorkingCopyApplyAnswer,
  type WorkingCopyClient,
} from "./client";
import { languageTexts } from "./language-texts";
import type {
  RenderSettings,
  WorkingCopyChange,
  WorkingCopyDiagnostic,
  WorkingCopyErrorCode,
} from "./worker/protocol";

/** The newest compile of the working copy. */
export interface WorkingCopyCompiled {
  readonly version: number;
  readonly result: CompileResult;
  /** `result.diagnostics` with their messages in the UI locale, for the hook's audience. */
  readonly diagnostics: readonly WorkingCopyDiagnostic[];
}

export interface WorkingCopyError {
  readonly version: number;
  readonly code: WorkingCopyErrorCode;
  readonly message: string;
}

export interface WorkingCopy {
  /**
   * `undefined` until the first compile of the loaded files, and for another set of `files` until
   * that set is loaded: a compile never outlives the files it belongs to (a ref switch).
   */
  readonly compiled: WorkingCopyCompiled | undefined;
  /** The newest version sent (load or change). */
  readonly version: number;
  /** True while the newest version is neither compiled nor refused. */
  readonly pending: boolean;
  /** The last refused change or failed compile, until a compile of its version or a newer one. */
  readonly error: WorkingCopyError | undefined;
  /** Changes the working copy; the compile follows debounced. */
  readonly update: (change: WorkingCopyChange) => void;
  /**
   * Applies edit operations in the worker (`WorkingCopyClient.apply`): an `applied` answer is the
   * newest compile; a `refused` one leaves the working copy, and its compile, as they were.
   * `pending` does not wait for it: the promise does.
   */
  readonly apply: (
    operations: readonly EditOperation[],
    change?: WorkingCopyChange,
  ) => Promise<WorkingCopyApplyAnswer>;
  /** The working-copy files as typed so far (the loaded files plus every change). */
  readonly files: () => FileSet;
  /** The documents the worker compiles with, as last sent (`WorkingCopyClient.documents`). */
  readonly documents: () => DocumentList | undefined;
  /**
   * The worker's language server, for the editor's language client: `listener` gets its JSON-RPC
   * port, a new one for every new worker, and `undefined` when the worker stops
   * (`WorkingCopyClient.languageServer`). Returns the unsubscribe.
   */
  readonly languageServer: (listener: LanguageServerListener) => () => void;
}

export interface UseWorkingCopyOptions {
  /** The files to start from (the loaded commit); a new set replaces the working copy. */
  readonly files: FileSet | undefined;
  /**
   * The documents of those files (`documentList`), read when `files` load: another list alone loads
   * nothing, it goes to the worker with `update`.
   */
  readonly documents?: DocumentList | undefined;
  /** Names in messages follow the audience (`diagnosticLabels`). */
  readonly audience: Audience;
  /** Tests: the worker to use (default: the module worker, or the main thread without `Worker`). */
  readonly factory?: WorkerFactory;
}

interface State {
  /** The files the worker loaded last: `compiled` and `error` belong to them. */
  readonly files: FileSet | undefined;
  readonly version: number;
  readonly compiled: WorkingCopyCompiled | undefined;
  readonly error: WorkingCopyError | undefined;
}

export function useWorkingCopy(options: UseWorkingCopyOptions): WorkingCopy {
  const { files, documents, audience, factory } = options;
  const { locale } = useLocale();
  const [client] = useState<WorkingCopyClient>(() => createWorkingCopyClient(factory));
  const [state, setState] = useState<State>({
    files: undefined,
    version: 0,
    compiled: undefined,
    error: undefined,
  });
  const render = useMemo<RenderSettings>(
    () => ({ texts: diagnosticTexts(locale), audience, language: languageTexts(locale) }),
    [locale, audience],
  );
  // The settings a load starts with, without making the load depend on them.
  const renderAtLoad = useRef(render);
  const documentsAtLoad = useRef(documents);
  documentsAtLoad.current = documents;

  useEffect(() => {
    const unsubscribe = client.subscribe((response) => {
      setState((current) => {
        // The client may send a version itself (the reload of a replaced worker), so every
        // answer raises the newest version.
        const newest = Math.max(current.version, response.version);
        if (response.type === "error") return { ...current, version: newest, error: response };
        if (response.type === "refused") {
          // Nothing changed: the last compile is the working copy as of this version too.
          return current.compiled === undefined
            ? { ...current, version: newest }
            : {
                ...current,
                version: newest,
                compiled: { ...current.compiled, version: response.version },
              };
        }
        const { version, result, diagnostics } = response;
        if (current.compiled !== undefined && version < current.compiled.version) return current;
        // An error stays until a compile of its version or a newer one.
        const error =
          current.error !== undefined && current.error.version > version
            ? current.error
            : undefined;
        return { ...current, version: newest, compiled: { version, result, diagnostics }, error };
      });
    });
    return () => {
      unsubscribe();
      client.terminate();
    };
  }, [client]);

  useEffect(() => {
    if (files === undefined) return;
    const version = client.load(files, renderAtLoad.current, documentsAtLoad.current);
    setState({ files, version, compiled: undefined, error: undefined });
  }, [client, files]);

  useEffect(() => {
    renderAtLoad.current = render;
    client.setRender(render);
  }, [client, render]);

  const update = useCallback(
    (change: WorkingCopyChange) => {
      const version = client.update(change);
      setState((current) => ({ ...current, version }));
    },
    [client],
  );
  const apply = useCallback(
    (operations: readonly EditOperation[], change?: WorkingCopyChange) =>
      client.apply(operations, change),
    [client],
  );
  const currentFiles = useCallback(() => client.files(), [client]);
  const currentDocuments = useCallback(() => client.documents(), [client]);
  const languageServer = useCallback(
    (listener: LanguageServerListener) => client.languageServer(listener),
    [client],
  );

  // Until the load effect has run for new files, the state is the old files': none of it is shown.
  const loaded = state.files === files;
  const compiled = loaded ? state.compiled : undefined;
  const error = loaded ? state.error : undefined;
  return {
    compiled,
    version: state.version,
    // A refused change is answered by its error, not by a compile.
    pending:
      state.version > 0 && compiled?.version !== state.version && error?.version !== state.version,
    error,
    update,
    apply,
    files: currentFiles,
    documents: currentDocuments,
    languageServer,
  };
}
