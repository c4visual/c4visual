/**
 * The step links a user changes in the process editor (web-step-linking-panel): the process
 * editor's working copy (`useWorkingCopy`, the working-copy worker) holds the loaded commit's
 * files, and every picker change applies `linkStep` (ADR-0022) right away through the worker's
 * `apply` (`applyOperations` of `@c4visual/engine`, off the main thread). No server call per
 * change: the files load once with the page. The page shows the worker's compile: the badges, the
 * coverage chip and the panel follow it. The `.bpmn` the planner and the compile read is the
 * drawing as it is at that moment, so a task drawn in this session gets its step at its place in
 * the flow (the `stepOrder` hint).
 *
 * A lane's performer ("Wer arbeitet hier?", web-step-linking-lanes-expert) applies
 * `setLanePerformer` the same way (`applyLane`). "Neues Werkzeug…" (web-link-new-local-tool)
 * applies `addLocalSystem` and the step's `linkStep` as one batch (`applyNewTool`, all or nothing);
 * an id the planner finds taken is applied again with its suggestion (`withToolId`).
 *
 * Changes apply one after another, each on the result of the one before. The form shows the
 * value it asked for at once (`pending`, `pendingLanes`), until the change has applied or was
 * refused.
 *
 * The drawing goes to the working copy too (`drawing`, web-process-editor-live-findings): each
 * changed drawing (`saveXML`) is an update of the `.bpmn`, and back as loaded the loaded text, so
 * the worker's compile (badges, coverage, findings) follows the drawing as well as the links. A
 * link whose element the drawing deleted (a step of a deleted task, also one drawn in this
 * session, or a deleted lane's mapping) is a link the save removes (`removedLinks`, the save's
 * `orphanedLinks`); `findings` compares the working copy without them with the loaded commit
 * (`liveFindings`), once the compile of the newest drawing and links is in.
 *
 * The save (web-process-editor-save) reads `loaded`, `files` and the drawing, and removes the
 * links `removedLinks` names (the same `orphanedLinks`, worked out again on the files it writes).
 * When the ref moved meanwhile, `carry` applies the recorded `operations` (the link and lane
 * changes) again on the next loaded commit (ADR-0022: operations, not text, carry over), each with
 * the meaning it had: a new tool whose id the next commit took is declared under the planner's
 * suggestion, and every later link to it names that id (`ToolReplay`); a link to a new tool the
 * replay could not declare again is that step's refusal, never a link to whatever has its key now.
 *
 * A new diagram (`newDiagram`, web-process-new-diagram) starts the working copy from the loaded
 * files plus the template at `bpmnFile`, and each load applies `setProcessBpmn` first, so the
 * `.c4v` names the new file and a save writes both in one change. When the loaded commit's process
 * names a `.bpmn` already (it got one meanwhile and the user kept the new diagram), its
 * links point into that drawing, not the template: the links the new one leaves without their
 * element are the ones the save removes.
 */
import type { Audience, BpmnCoverage, WorkspaceFile } from "@c4visual/api-contract";
import { type BpmnDocument, parseBpmn } from "@c4visual/bpmn";
import {
  type AddLocalSystem,
  type DocumentList,
  type EditFailure,
  type EditOperation,
  elementsOfKind,
  type FileSet,
  type LandscapeKey,
  type LinkStep,
  type ModelDocument,
  type PerformerKey,
  type Process,
  type ProcessKey,
  type ProcessStep,
  type SetLanePerformer,
  type SetProcessBpmn,
} from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { type Compiled, commitWorkspaceQuery } from "../views/compiled";
import { findElement } from "../views/names";
import type { WorkerFactory } from "../working-copy/client";
import { useWorkingCopy } from "../working-copy/use-working-copy";
import type { WorkingCopyChange } from "../working-copy/worker/protocol";
import { type StepLinkValue, sameStepLinks } from "./link-options";
import {
  type LiveFindings,
  liveFindings,
  type OrphanedLinks,
  orphanedLinks,
} from "./live-findings";
import {
  isEditFailure,
  localSystemKey,
  type NewToolBatch,
  replayedLink,
  replayedToolBatch,
  type ToolReplay,
  toolReplay,
  withToolId,
} from "./new-tool";

/**
 * The edit operations the process editor applies: links, lanes, new local tools, and a new
 * diagram's `setProcessBpmn` (applied on every load, never one of `operations`).
 */
export type ProcessEditOperation = LinkStep | SetLanePerformer | AddLocalSystem | SetProcessBpmn;

/**
 * Why a change of `step` (the BPMN id of the step, of the lane for `setLanePerformer`, or the
 * process key for a new diagram's `setProcessBpmn`) did not apply: the planner's refusal, or an
 * unexpected error (a planner bug, a failed worker).
 */
export type LinkRefusal =
  | { readonly kind: "refused"; readonly step: string; readonly failure: EditFailure }
  | { readonly kind: "failed"; readonly step: string };

/** The drawing as the modeler has it, for the working copy. */
export interface DrawingState {
  /** Its `.bpmn` text (`saveXML`); `undefined` while it is as loaded. */
  readonly xml: string | undefined;
  /** The drawing, parsed (`undefined` before the first parse). */
  readonly document: BpmnDocument | undefined;
  /**
   * What the drawing is compared with, parsed (`Drawing.base`): the loaded `.bpmn`, or after a
   * rebase that kept "Meine Fassung" the new head's, so the orphans are those the
   * save removes.
   */
  readonly base: BpmnDocument | undefined;
  /** True while a modeler change is not read yet (the drawing's debounce): no live check. */
  readonly pending: boolean;
}

export interface LinkWorkingCopy {
  /**
   * The working copy's newest compile (the worker's), at a synthetic commit id
   * (`linksCommit`, so the views derive it anew); `undefined` while neither the links nor
   * the drawing differ from the loaded commit.
   */
  readonly compiled: Compiled | undefined;
  /**
   * What the unsaved changes do to the findings against the loaded commit (without the findings
   * about `removedLinks`); `undefined` without a change, and while the compile of the newest
   * drawing and links is missing (the drawing's or the worker's debounce, an apply in flight, a
   * failed compile), so the check never shows a stale result.
   */
  readonly findings: LiveFindings | undefined;
  /**
   * The links whose BPMN element the drawing deleted (`orphanedLinks`: steps and lanes, sorted):
   * the links the save removes.
   */
  readonly removedLinks: OrphanedLinks;
  /** The `.c4v` files that differ from the loaded commit, sorted by path: what a save writes. */
  readonly changes: readonly WorkspaceFile[];
  /** BPMN ids of the steps whose links differ from the loaded commit, sorted. */
  readonly changedSteps: readonly string[];
  /** BPMN ids of the lanes whose performer differs from the loaded commit, sorted. */
  readonly changedLanes: readonly string[];
  /**
   * True while a change is applying, also while changes kept by `carry` wait for the next loaded
   * commit's files: until they apply, they are unsaved work the links do not show yet.
   */
  readonly applying: boolean;
  /**
   * The refused changes by step (the BPMN id of the step or lane, or the process key: the
   * refusal's `step`), each until a change of that step applies: a replay (`carry`) that refuses
   * several batches shows each one on its own step, never only the last.
   */
  readonly refusals: ReadonlyMap<string, LinkRefusal>;
  /** What the form shows per step while its changes apply: the value it asked for. */
  readonly pending: Readonly<Record<string, StepLinkValue>>;
  /** What the lane picker shows per lane while its changes apply (`null`: no performer). */
  readonly pendingLanes: Readonly<Record<string, PerformerKey | null>>;
  /**
   * Applies `operation` after the changes before it. `next` is what the form shows meanwhile;
   * `bpmn` reads the drawing (the `.bpmn` text the planner and the compile see). `onApplied` runs
   * once the change has applied, in the same turn, so no render shows the link without what it
   * does to the drawing; never for a refused or dropped change, nor when `carry` applies it again.
   */
  readonly apply: (
    operation: LinkStep,
    next: StepLinkValue | undefined,
    bpmn: () => Promise<string | undefined>,
    onApplied?: () => void,
  ) => void;
  /** As `apply`, for a lane's performer; the picker shows `operation.performer` meanwhile. */
  readonly applyLane: (
    operation: SetLanePerformer,
    bpmn: () => Promise<string | undefined>,
  ) => void;
  /**
   * "Neues Werkzeug…": `addLocalSystem` and the step's `linkStep` to it in one apply, after the
   * changes before it. Refused with `id_taken` or `invalid_id`, it applies again with the
   * planner's suggested id.
   * `next` is what the form shows meanwhile.
   */
  readonly applyNewTool: (
    batch: NewToolBatch,
    next: StepLinkValue,
    bpmn: () => Promise<string | undefined>,
  ) => void;
  /**
   * The drawing changed (or is back as loaded): the working copy's `.bpmn` follows it, compiled
   * debounced like every update.
   */
  readonly drawing: (drawing: DrawingState) => void;
  /**
   * Back to the loaded commit ("Verwerfen"): drops every change, also those still applying or
   * kept by `carry`.
   */
  readonly reset: () => void;
  /** The loaded commit's files; `undefined` until they are there (and on a read-only page). */
  readonly loaded: FileSet | undefined;
  /** The working copy's files: `loaded` plus every applied change. */
  readonly files: FileSet | undefined;
  /** The loaded commit's documents (their content ids): the process editor never changes one. */
  readonly documents: DocumentList | undefined;
  /** The applied link, lane and new-tool changes since the loaded commit, in order. */
  readonly operations: readonly ProcessEditOperation[];
  /**
   * Keeps `operations` for the next loaded commit (the ref moved, web-process-editor-save): once
   * its files are in the working copy they apply again, one after another, with `bpmn` as the
   * drawing. A refused one shows as the step's (or lane's) refusal (`refusals`), also while later
   * ones apply or are refused on other steps. `saved` are the operations a save already wrote to
   * that commit (the page's own commit): while they are the first of `operations`, only
   * the ones after them apply again. A new tool declared again under another id (a taken id) takes
   * its later links along; a link to one that did not apply again is refused on its step. What
   * applied is recorded with the ids it got, so a second `carry` applies it unchanged.
   */
  readonly carry: (
    bpmn: () => Promise<string | undefined>,
    saved?: readonly EditOperation[],
  ) => void;
}

export interface UseLinkWorkingCopyOptions {
  /** The commit the editor loaded (the drawing's); its files are the working copy's base. */
  readonly commit: string | undefined;
  /** The process being edited and its `.bpmn` path. */
  readonly process: ProcessKey;
  readonly bpmnFile: string;
  /**
   * A new diagram (web-process-new-diagram): the template's text for a process without a `.bpmn`.
   * The working copy starts from the loaded files plus this text at `bpmnFile` ("as loaded" for
   * the drawing) and applies `setProcessBpmn` on every load, before any other change, so links
   * plan against the new diagram and the save writes both files. Not one of `operations`: each
   * load applies it again.
   */
  readonly newDiagram?: string;
  readonly newDiagramLanes?: readonly SetLanePerformer[];
  /**
   * The loaded commit's compile (the server's): the base of `changedSteps`. A compile of another
   * commit than `commit` is ignored.
   */
  readonly base: Compiled | undefined;
  /** False for a read-only page: the files are not loaded and nothing applies. */
  readonly enabled: boolean;
  /** Names in the worker's messages follow the audience. */
  readonly audience: Audience;
  /** Tests: the worker to use (default: the module worker, or the main thread without `Worker`). */
  readonly factory?: WorkerFactory;
}

interface State {
  /** The working copy's files: the loaded commit's plus every applied change. */
  readonly files: FileSet | undefined;
  /** By step (`LinkRefusal.step`): a refusal stays until a change of its own step applies. */
  readonly refusals: ReadonlyMap<string, LinkRefusal>;
  readonly pending: Readonly<Record<string, StepLinkValue>>;
  readonly pendingLanes: Readonly<Record<string, PerformerKey | null>>;
  readonly queued: number;
  /**
   * The applied changes, one batch per apply, in order, each as it applied (a new tool with the
   * id it got) and with its retry, so `carry` applies it again the same way.
   */
  readonly batches: readonly Batch[];
}

const EMPTY: State = {
  files: undefined,
  refusals: new Map(),
  pending: {},
  pendingLanes: {},
  queued: 0,
  batches: [],
};

/** One apply: its operations, the step or lane a refusal belongs to, and a retry after one. */
interface Batch {
  /** Reapplied from the new diagram on each load, not user intent to replay twice. */
  readonly initialization?: true;
  readonly operations: readonly ProcessEditOperation[];
  /** The BPMN id of the step (or the lane) the change is about. */
  readonly target: string;
  /** The batch to apply instead after `failure`, if there is one (a taken id). */
  readonly retry?: (failure: EditFailure) => Batch | undefined;
  /** The key of the new local system it declares (a new tool's), for a replay. */
  readonly declares?: LandscapeKey;
  /**
   * The batch as a replay applies it (`carry`): new tools named by the keys the replay gave them,
   * or the refusal of a link to one it dropped. Absent: it names no system.
   */
  readonly replayed?: (replay: ToolReplay) => Batch | EditFailure;
}

/** How often a refused batch applies again with its `retry`. */
const MAX_RETRIES = 3;

/** A new tool's batch, applied again with the planner's suggestion for a taken id. */
function newToolApply(batch: NewToolBatch): Batch {
  return {
    operations: [batch.tool, batch.link],
    target: batch.link.step,
    retry: (failure) => {
      const next = withToolId(batch, failure);
      return next === undefined ? undefined : newToolApply(next);
    },
    declares: localSystemKey(batch.tool.department, batch.tool.id),
    replayed: (replay) => {
      const next = replayedToolBatch(batch, replay);
      return isEditFailure(next) ? next : newToolApply(next);
    },
  };
}

/** A step's link change; a replay names a new tool it links to by the key the tool got. */
function linkApply(operation: LinkStep): Batch {
  if (operation.system === undefined || operation.system === null) {
    return { operations: [operation], target: operation.step };
  }
  return {
    operations: [operation],
    target: operation.step,
    replayed: (replay) => {
      const next = replayedLink(operation, replay);
      return isEditFailure(next) ? next : linkApply(next);
    },
  };
}

export function useLinkWorkingCopy(options: UseLinkWorkingCopyOptions): LinkWorkingCopy {
  const { commit, process, bpmnFile, newDiagram, enabled, audience, factory } = options;
  // Per mounted page, as its working copy (whose versions start again at each mount).
  const instance = useId();
  const base = options.base?.commit === commit ? options.base : undefined;
  // Loaded with the page, so no change waits for (or causes) a server call.
  const loaded = useQuery({
    ...commitWorkspaceQuery(commit ?? ""),
    enabled: enabled && commit !== undefined,
  });
  const loadedFiles = enabled ? loaded.data?.files : undefined;
  const documents = enabled ? loaded.data?.documents : undefined;
  // What the working copy starts from: the loaded files, with a new diagram's template.
  const startFiles = useMemo(
    () =>
      loadedFiles === undefined || newDiagram === undefined
        ? loadedFiles
        : new Map(loadedFiles).set(bpmnFile, newDiagram),
    [loadedFiles, newDiagram, bpmnFile],
  );
  // The worker loads the commit's files once (a refetch of the same commit keeps its working
  // copy); "Verwerfen" after a change loads them again: a new set of the same files.
  const [reloads, setReloads] = useState(0);
  const filesLoaded = startFiles !== undefined;
  const filesRef = useRef(startFiles);
  filesRef.current = startFiles;
  // biome-ignore lint/correctness/useExhaustiveDependencies: the commit and a reload are the triggers
  const workingFiles = useMemo(
    () => (filesRef.current === undefined ? undefined : new Map(filesRef.current)),
    [commit, filesLoaded, reloads],
  );
  const {
    apply: applyInWorker,
    update: updateInWorker,
    files: workerFiles,
    compiled: newest,
    pending: compiling,
    error: compileError,
    version: newestVersion,
  } = useWorkingCopy({
    files: workingFiles,
    documents,
    audience,
    ...(factory === undefined ? {} : { factory }),
  });
  const [state, setState] = useState<State>(EMPTY);
  // The state the next change starts from, ahead of React's (changes queue up before a render).
  const current = useRef<State>(EMPTY);
  const chain = useRef<Promise<void>>(Promise.resolve());
  // Raised by every reset: changes of an earlier generation are dropped when they finish.
  const generation = useRef(0);

  const update = useCallback((next: (state: State) => State) => {
    current.current = next(current.current);
    setState(current.current);
  }, []);

  // The drawing: what the modeler has (`wanted`: its text, `undefined` as loaded), what the
  // working copy's `.bpmn` is (`sent`, the same way), and the parsed drawing for the orphans.
  const wanted = useRef<string | undefined>(undefined);
  const sent = useRef<string | undefined>(undefined);
  const [drawn, setDrawn] = useState<DrawnState>(UNDRAWN);
  const loadedFilesRef = useRef(startFiles);
  loadedFilesRef.current = startFiles;
  // The worker has loaded (the hook's load runs before the effect below): updates may follow.
  const ready = useRef(false);
  const sync = useCallback(() => {
    const files = loadedFilesRef.current;
    if (!ready.current || files === undefined || wanted.current === sent.current) return;
    const xml = wanted.current ?? files.get(bpmnFile);
    if (xml === undefined) return;
    sent.current = wanted.current;
    updateInWorker({ upsert: [[bpmnFile, xml]] });
  }, [bpmnFile, updateInWorker]);
  // A (re)load starts from the loaded `.bpmn`; a drawing changed before it follows it.
  useEffect(() => {
    ready.current = workingFiles !== undefined;
    sent.current = undefined;
    sync();
  }, [workingFiles, sync]);
  const drawing = useCallback(
    (next: DrawingState) => {
      if (!enabled) return;
      wanted.current = next.xml;
      const changed = next.xml !== undefined;
      setDrawn((state) =>
        state.changed === changed &&
        state.document === next.document &&
        state.base === next.base &&
        state.pending === next.pending
          ? state
          : { changed, document: next.document, base: next.base, pending: next.pending },
      );
      sync();
    },
    [enabled, sync],
  );

  // Drops the link changes, also those still applying; with `drawing` it drops the drawing too and
  // loads the same commit's files again ("Verwerfen"), else the drawing stays and goes onto the
  // new commit's files (a new set anyway, so no second load that would drop carried changes).
  const clear = useCallback(
    (drawing: boolean) => {
      generation.current += 1;
      chain.current = Promise.resolve();
      const changed =
        current.current.files !== undefined ||
        current.current.queued > 0 ||
        sent.current !== undefined;
      update(() => EMPTY);
      if (drawing) {
        wanted.current = undefined;
        setDrawn(UNDRAWN);
      }
      if (drawing && changed) setReloads((count) => count + 1);
    },
    [update],
  );

  // Another loaded commit starts a new working copy, of its files, with the drawing as it is: the
  // (re)load effect above sends it onto them.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the commit is the trigger
  useEffect(() => clear(false), [commit, clear]);

  const enqueue = useCallback(
    (
      batch: Batch,
      pend: (state: State) => State,
      bpmn: () => Promise<string | undefined>,
      replay?: ToolReplay,
      onApplied?: () => void,
    ) => {
      if (!enabled) return;
      const ownGeneration = generation.current;
      const { target } = batch;
      update((state) => ({ ...pend(state), queued: state.queued + 1 }));
      const run = async () => {
        if (generation.current !== ownGeneration) return;
        if (commit === undefined) throw new Error("no commit is loaded");
        const xml = await bpmn();
        if (generation.current !== ownGeneration) return;
        // The worker waits for its first load (the loaded commit's files) and plans on its copy
        // of them, with every change before this one. A refused batch leaves the working copy as
        // it was, so its retry (a taken id) plans on the same files.
        const change: WorkingCopyChange | undefined =
          xml === undefined ? undefined : { upsert: [[bpmnFile, xml]] };
        // A replay names the new tools by the keys it gave them, and refuses a link to one it
        // could not declare again, before the worker plans it.
        const replayed =
          replay === undefined || batch.replayed === undefined ? batch : batch.replayed(replay);
        if (isEditFailure(replayed)) {
          update((state) => {
            const queued = state.queued - 1;
            return {
              ...state,
              queued,
              pending: queued === 0 ? {} : state.pending,
              pendingLanes: queued === 0 ? {} : state.pendingLanes,
              refusals: refused(state.refusals, {
                kind: "refused",
                step: target,
                failure: replayed,
              }),
            };
          });
          return;
        }
        // Dropped until it applies: a refusal, an error or a reset leaves its links without it.
        const declared = replayed.declares;
        if (replay !== undefined && declared !== undefined) replay.dropped.add(declared);
        let applied = replayed;
        let answer = await applyInWorker(applied.operations, change);
        for (let retries = 0; retries < MAX_RETRIES && answer.type === "refused"; retries += 1) {
          if (generation.current !== ownGeneration) return;
          const retry = applied.retry?.(answer.failure);
          if (retry === undefined) break;
          applied = retry;
          answer = await applyInWorker(applied.operations, change);
        }
        if (generation.current !== ownGeneration) return;
        if (answer.type !== "applied" && answer.type !== "refused") {
          throw new Error(answer.type === "error" ? answer.message : "dropped");
        }
        // Declared again, perhaps under another id: its later links follow it there.
        if (answer.type === "applied" && replay !== undefined && declared !== undefined) {
          replay.dropped.delete(declared);
          if (applied.declares !== undefined && applied.declares !== declared) {
            replay.renamed.set(declared, applied.declares);
          }
        }
        // An applied change wrote the drawing: the working copy's `.bpmn` from now on.
        if (answer.type === "applied" && xml !== undefined) sent.current = xml;
        const workingCopyFiles = workerFiles();
        update((state) => {
          const queued = state.queued - 1;
          const pending = queued === 0 ? {} : state.pending;
          const pendingLanes = queued === 0 ? {} : state.pendingLanes;
          if (answer.type === "refused") {
            return {
              ...state,
              queued,
              pending,
              pendingLanes,
              refusals: refused(state.refusals, {
                kind: "refused",
                step: target,
                failure: answer.failure,
              }),
            };
          }
          return {
            // The worker's files as of this answer (the client follows every applied one).
            files: workingCopyFiles,
            // Only this step's refusal goes: the others' changes are still missing from the save,
            // also a replay's refused batch that was not the last.
            refusals: withoutRefusal(state.refusals, target),
            pending,
            pendingLanes,
            queued,
            // A new diagram's `setProcessBpmn` applies on every load anyway.
            batches: applied.initialization === true ? state.batches : [...state.batches, applied],
          };
        });
        if (answer.type === "applied") {
          // Apart from the `catch` below: the change is applied and counted already.
          try {
            onApplied?.();
          } catch (error) {
            console.error(error);
          }
        }
      };
      chain.current = chain.current.then(run).catch(() => {
        if (generation.current !== ownGeneration) return;
        update((state) => {
          const queued = state.queued - 1;
          return {
            ...state,
            queued,
            pending: queued === 0 ? {} : state.pending,
            pendingLanes: queued === 0 ? {} : state.pendingLanes,
            refusals: refused(state.refusals, { kind: "failed", step: target }),
          };
        });
      });
    },
    [applyInWorker, bpmnFile, commit, enabled, update, workerFiles],
  );

  const apply = useCallback(
    (
      operation: LinkStep,
      next: StepLinkValue | undefined,
      bpmn: () => Promise<string | undefined>,
      onApplied?: () => void,
    ) =>
      enqueue(
        linkApply(operation),
        (state) =>
          next === undefined
            ? state
            : { ...state, pending: { ...state.pending, [operation.step]: next } },
        bpmn,
        undefined,
        onApplied,
      ),
    [enqueue],
  );
  const applyNewTool = useCallback(
    (batch: NewToolBatch, next: StepLinkValue, bpmn: () => Promise<string | undefined>) =>
      enqueue(
        newToolApply(batch),
        (state) => ({ ...state, pending: { ...state.pending, [batch.link.step]: next } }),
        bpmn,
      ),
    [enqueue],
  );
  const applyLane = useCallback(
    (operation: SetLanePerformer, bpmn: () => Promise<string | undefined>) =>
      enqueue(
        { operations: [operation], target: operation.lane },
        (state) => ({
          ...state,
          pendingLanes: { ...state.pendingLanes, [operation.lane]: operation.performer },
        }),
        bpmn,
      ),
    [enqueue],
  );

  // A new diagram: every load of the working copy (the first, "Verwerfen", the next commit) links
  // the process to its template first; this effect runs before the carried changes' below.
  // Once per load (`created`: the files it was applied on).
  const created = useRef<FileSet | undefined>(undefined);
  useEffect(() => {
    if (newDiagram === undefined || workingFiles === undefined) return;
    if (created.current === workingFiles) return;
    created.current = workingFiles;
    enqueue(
      {
        operations: [
          { op: "setProcessBpmn", process, bpmn: bpmnFile },
          ...(options.newDiagramLanes ?? []),
        ],
        target: process,
        initialization: true,
      },
      (state) => state,
      noDrawing,
    );
  }, [workingFiles, newDiagram, process, bpmnFile, enqueue, options.newDiagramLanes]);

  // Changes to apply again once the next commit's files are loaded (`carry`): this effect runs
  // after `useWorkingCopy`'s load of them, so they plan on the new commit.
  const carried = useRef<
    | {
        readonly batches: readonly Batch[];
        readonly bpmn: () => Promise<string | undefined>;
      }
    | undefined
  >(undefined);
  const carriedFrom = useRef<string | undefined>(undefined);
  // Kept changes wait for the next commit's files: the page counts them as applying meanwhile, so
  // it neither shows "nothing unsaved" nor follows the ref back while they are out of view.
  const [carrying, setCarrying] = useState(false);
  const carry = useCallback(
    (bpmn: () => Promise<string | undefined>, saved: readonly EditOperation[] = []) => {
      const { batches } = current.current;
      const rest = batches.slice(savedBatches(batches, saved));
      carried.current = { batches: rest, bpmn };
      carriedFrom.current = commit;
      setCarrying(rest.length > 0);
    },
    [commit],
  );
  const reset = useCallback(() => {
    carried.current = undefined;
    carriedFrom.current = undefined;
    setCarrying(false);
    clear(true);
  }, [clear]);
  useEffect(() => {
    const waiting = carried.current;
    if (waiting === undefined || workingFiles === undefined || carriedFrom.current === commit) {
      return;
    }
    carried.current = undefined;
    carriedFrom.current = undefined;
    setCarrying(false);
    // Batch by batch, so a new tool and its link stay one apply, and an id the next commit has
    // taken meanwhile gets the planner's suggestion as on the first apply. One replay for all of
    // them: the batches after a new tool name it by the key it got (`ToolReplay`).
    const replay = toolReplay();
    for (const batch of waiting.batches) enqueue(batch, (state) => state, waiting.bpmn, replay);
  }, [workingFiles, commit, enqueue]);

  // The worker's newest compile: of the loaded files, every applied change and the drawing.
  const compiled = useMemo((): Compiled | undefined => {
    if (newest === undefined || commit === undefined) return undefined;
    const { result } = newest;
    return {
      commit: linksCommit(commit, instance, newest.version),
      model: result.model,
      diagnostics: result.diagnostics,
      stepSequences: result.stepSequences,
      bpmnCoverage: result.bpmnCoverage as readonly BpmnCoverage[],
    };
  }, [newest, commit, instance]);

  const changes = useMemo(
    () => (loadedFiles === undefined ? [] : c4vChanges(loadedFiles, state.files)),
    [loadedFiles, state.files],
  );
  const shown = changes.length > 0 || state.queued > 0 || drawn.changed ? compiled : undefined;
  const changedSteps = useMemo(
    () =>
      compiled === undefined || base === undefined || changes.length === 0
        ? []
        : changedStepIds(base, compiled, process),
    [base, compiled, changes.length, process],
  );
  const changedLanes = useMemo(
    () =>
      compiled === undefined || base === undefined || changes.length === 0
        ? []
        : changedLaneIds(base, compiled, process),
    [base, compiled, changes.length, process],
  );
  const operations = useMemo(
    () => state.batches.flatMap((batch) => batch.operations),
    [state.batches],
  );
  const linked = useLinkedDrawing(
    newDiagram === undefined ? undefined : processOf(base, process)?.bpmnFile,
    loadedFiles,
  );
  // Also for a drawing as loaded, as the save does (`prepareProcessSave`): a link added in this
  // session can name a task the drawing no longer has (drawn, linked, then undone). A new diagram
  // that replaces the loaded one is compared with the drawing the loaded links point into.
  const removed = useMemo(
    () =>
      orphanedLinks(
        {
          process: processOf(base, process),
          document: linked.found ? linked.document : drawn.base,
        },
        {
          process: processOf(shown ?? base, process),
          document: drawn.document,
          documents: documentsOf(shown ?? base),
        },
      ),
    [base, shown, process, drawn, linked],
  );
  // The check waits for the compile of the newest drawing and links: none while a modeler change
  // is unread, the worker compiles, a change applies, or the newest compile failed.
  const settled =
    !drawn.pending &&
    !linked.pending &&
    !compiling &&
    state.queued === 0 &&
    (compileError === undefined || compileError.version < newestVersion);
  const findings = useMemo(
    () =>
      shown === undefined || base === undefined || !settled
        ? undefined
        : liveFindings(base, shown, process, removed),
    [shown, base, process, removed, settled],
  );

  return {
    compiled: shown,
    findings,
    removedLinks: removed,
    changes,
    changedSteps,
    changedLanes,
    applying: state.queued > 0 || carrying,
    refusals: state.refusals,
    pending: state.pending,
    pendingLanes: state.pendingLanes,
    apply,
    applyLane,
    applyNewTool,
    drawing,
    reset,
    loaded: loadedFiles,
    files: state.files ?? loadedFiles,
    documents,
    operations,
    carry,
  };
}

/**
 * The view cache's commit of a working-copy compile (`<commit>+links.<instance>.<version>`): per
 * mounted page and compile version, since a reopened editor's working copy counts its versions
 * from the start again, so two editors on one commit never share a cached view (their badges).
 */
function linksCommit(commit: string, instance: string, version: number): string {
  return `${commit}+links.${instance}.${version}`;
}

/**
 * How many of the first `batches` hold exactly the operations of `saved`, in order (what the
 * page's own commit wrote already); 0 when `saved` is not where `batches` start (they
 * were reset since, so every batch is newer work).
 */
export function savedBatches(
  batches: readonly { readonly operations: readonly EditOperation[] }[],
  saved: readonly EditOperation[],
): number {
  let count = 0;
  let operations = 0;
  for (const batch of batches) {
    if (operations === saved.length) break;
    const matches = batch.operations.every(
      (operation, index) => saved[operations + index] === operation,
    );
    if (!matches) return 0;
    operations += batch.operations.length;
    count += 1;
  }
  return operations === saved.length ? count : 0;
}

/** The parsed `.bpmn` the loaded process's links point into, when it is not the working copy's. */
interface LinkedDrawing {
  /** The loaded commit has that file. */
  readonly found: boolean;
  readonly document: BpmnDocument | undefined;
  readonly pending: boolean;
}

const NOT_LINKED: LinkedDrawing = { found: false, document: undefined, pending: false };

/**
 * A new diagram's working copy starts from the template, but the loaded commit's process may name
 * a `.bpmn` already: that file of the loaded commit (`file`, also at the new
 * diagram's own path), parsed, is what the loaded links point into.
 */
function useLinkedDrawing(file: string | undefined, loaded: FileSet | undefined): LinkedDrawing {
  const xml = file === undefined ? undefined : loaded?.get(file);
  const [parsed, setParsed] = useState<{
    readonly xml: string;
    readonly document: BpmnDocument | undefined;
  }>();
  useEffect(() => {
    if (xml === undefined) return;
    let current = true;
    void parseBpmn(xml).then(
      (result) => {
        if (current) setParsed({ xml, document: result.ok ? result.document : undefined });
      },
      () => {
        if (current) setParsed({ xml, document: undefined });
      },
    );
    return () => {
      current = false;
    };
  }, [xml]);
  return useMemo(() => {
    if (xml === undefined) return NOT_LINKED;
    return parsed?.xml === xml
      ? { found: true, document: parsed.document, pending: false }
      : { found: true, document: undefined, pending: true };
  }, [xml, parsed]);
}

/** `refusals` with `refusal` as its step's (in place of an earlier one of that step). */
function refused(
  refusals: ReadonlyMap<string, LinkRefusal>,
  refusal: LinkRefusal,
): ReadonlyMap<string, LinkRefusal> {
  return new Map(refusals).set(refusal.step, refusal);
}

/** `refusals` without the one of `step`: a change of that step applied. */
function withoutRefusal(
  refusals: ReadonlyMap<string, LinkRefusal>,
  step: string,
): ReadonlyMap<string, LinkRefusal> {
  if (!refusals.has(step)) return refusals;
  const next = new Map(refusals);
  next.delete(step);
  return next;
}

/** A change that writes no drawing: the working copy keeps its `.bpmn`. */
async function noDrawing(): Promise<undefined> {
  return undefined;
}

/** Whether the drawing differs from the loaded one, both parsed, and whether a change is unread. */
interface DrawnState {
  readonly changed: boolean;
  readonly document: BpmnDocument | undefined;
  readonly base: BpmnDocument | undefined;
  readonly pending: boolean;
}

const UNDRAWN: DrawnState = {
  changed: false,
  document: undefined,
  base: undefined,
  pending: false,
};

/** The process in a compile, if the compile has it. */
function documentsOf(compiled: Compiled | undefined): readonly ModelDocument[] {
  return compiled === undefined ? [] : elementsOfKind(compiled.model, "document");
}

function processOf(compiled: Compiled | undefined, key: ProcessKey): Process | undefined {
  const element = compiled === undefined ? undefined : findElement(compiled.model, key);
  return element?.kind === "process" ? element : undefined;
}

/** The `.c4v` files of `files` whose content differs from `loaded` (or that are new), by path. */
function c4vChanges(loaded: FileSet, files: FileSet | undefined): WorkspaceFile[] {
  if (files === undefined) return [];
  return [...files]
    .filter(([path, content]) => path.endsWith(".c4v") && loaded.get(path) !== content)
    .map(([path, content]) => ({ path, content }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** Whether a step links the same in two compiles; a step only one of them has does not. */
function linksUnchanged(before: ProcessStep | undefined, after: ProcessStep | undefined): boolean {
  if (before === undefined || after === undefined) return before === after;
  return sameStepLinks(before, after);
}

/** BPMN ids whose step links differ between the two compiles of `process`, sorted. */
export function changedStepIds(before: Compiled, after: Compiled, process: ProcessKey): string[] {
  const stepsOf = (compiled: Compiled) => processOf(compiled, process)?.steps ?? [];
  const old = new Map(stepsOf(before).map((step) => [step.id, step]));
  const now = new Map(stepsOf(after).map((step) => [step.id, step]));
  const ids = new Set([...old.keys(), ...now.keys()]);
  return [...ids].filter((id) => !linksUnchanged(old.get(id), now.get(id))).sort();
}

/** BPMN ids of the lanes whose performer differs between the two compiles of `process`, sorted. */
export function changedLaneIds(before: Compiled, after: Compiled, process: ProcessKey): string[] {
  const performers = (compiled: Compiled) =>
    new Map(processOf(compiled, process)?.lanes.map((lane) => [lane.id, lane.performer]) ?? []);
  const old = performers(before);
  const now = performers(after);
  const ids = new Set([...old.keys(), ...now.keys()]);
  return [...ids].filter((id) => old.get(id) !== now.get(id)).sort();
}
