/**
 * The ref moved under the process editor's unsaved work (a refetch, or a save refused with
 * `ref_changed` or `proposal_changed`): the rebase dialog (`ProcessRebaseDialog`) opens once per
 * new head, as the Editor's "Stand geändert" does. "Abbrechen" keeps everything on the loaded commit
 * until the head moves again or "Speichern" asks (`reopen`), since the server would refuse
 * that save. "Aktualisieren" moves the page to the head and applies the link changes again there.
 */
import type { Process, ProcessKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RebaseFile } from "../editor/rebase";
import { type Compiled, commitFilesQuery } from "../views/compiled";
import { findElement } from "../views/names";
import type { LinkWorkingCopy } from "./link-working-copy";
import {
  movedToHead,
  type PageDiagram,
  type PageDiagramChange,
  tookHeadsDiagram,
} from "./loaded-diagram";
import { type NewDiagram, rebasedDiagramPath } from "./new-diagram";
import {
  type DiagramChoice,
  type DiagramMeanwhile,
  diagramMeanwhile,
  diagramRebase,
} from "./rebase-dialog";

export interface ProcessRebaseInput {
  readonly currentRef: string;
  /** The process as the ref's head has it. */
  readonly process: Process | undefined;
  readonly processKey: ProcessKey;
  /** The ref's head. */
  readonly head: Compiled | undefined;
  /** The page holds unsaved work that a new head concerns. */
  readonly holds: boolean;
  /** Where the `.bpmn` is, or goes for a new diagram. */
  readonly bpmnFile: string | undefined;
  /** The new diagram, until its first commit. */
  readonly created: NewDiagram | undefined;
  readonly page: PageDiagram;
  readonly update: (change: PageDiagramChange) => void;
  readonly links: LinkWorkingCopy;
  /** The loaded commit's compile. */
  readonly loadedCompiled: Compiled | undefined;
  /** The drawing differs from the loaded one. */
  readonly drawingDirty: boolean;
  /** The drawing that stays: the modeler's, when it changed. */
  readonly readDrawing: () => Promise<string | undefined>;
  /** The dialog opens: it replaces an open save, which would go to the old head. */
  readonly onOpen: () => void;
}

export interface ProcessRebase {
  /** The head to move to; `undefined`: the page is on the ref's. */
  readonly upstream: string | undefined;
  readonly open: boolean;
  /** How the `.bpmn` changed on both sides. */
  readonly diagram: RebaseFile | undefined;
  /** The process of a new diagram got one meanwhile. */
  readonly meanwhile: DiagramMeanwhile | undefined;
  /** Asks again for a head "Abbrechen" dismissed. */
  readonly reopen: () => void;
  readonly cancel: () => void;
  readonly choose: (choice: DiagramChoice) => void;
}

export function useProcessRebase(input: ProcessRebaseInput): ProcessRebase {
  const { currentRef, process, bpmnFile, created, page, update, links, loadedCompiled } = input;
  const { drawingDirty, readDrawing, onOpen } = input;
  const { diagram, ownCommit } = page;
  const head = input.head?.commit;
  const upstream =
    input.holds &&
    diagram !== undefined &&
    head !== undefined &&
    head !== diagram.commit &&
    head !== ownCommit?.from &&
    head !== ownCommit?.to
      ? head
      : undefined;
  const upstreamKey = upstream === undefined ? undefined : JSON.stringify([currentRef, upstream]);
  const [dismissed, setDismissed] = useState<string>();
  const reopen = useCallback(() => setDismissed(undefined), []);
  const asking = upstreamKey !== undefined && dismissed !== upstreamKey;

  // The drawing as it is when the dialog opens (each opening reads it again: after "Abbrechen"
  // the canvas may have changed); one that cannot be read counts as the loaded one.
  const [drawn, setDrawn] = useState<{
    readonly key: string;
    readonly mine: string | undefined;
  }>();
  useEffect(() => {
    if (!asking || upstreamKey === undefined) return;
    let current = true;
    readDrawing().then(
      (mine) => current && setDrawn({ key: upstreamKey, mine }),
      () => current && setDrawn({ key: upstreamKey, mine: undefined }),
    );
    return () => {
      current = false;
    };
  }, [asking, upstreamKey, readDrawing]);
  const files = useQuery({
    ...commitFilesQuery(upstream ?? ""),
    enabled: upstream !== undefined,
  }).data;
  const read = drawn !== undefined && drawn.key === upstreamKey ? drawn : undefined;
  const ready = asking && read !== undefined && files !== undefined;
  useEffect(() => {
    if (ready) onOpen();
  }, [ready, onOpen]);

  const loadedBpmn = bpmnFile === undefined ? undefined : links.loaded?.get(bpmnFile);
  // Where a new diagram goes on the new head: a path another process of the head names, or a file
  // the head has, is taken, and the new diagram gets a free one again.
  const nextBpmnFile =
    created === undefined ||
    upstream === undefined ||
    files === undefined ||
    input.head === undefined ||
    process === undefined
      ? bpmnFile
      : rebasedDiagramPath(created.path, process, input.head.model, files);
  const theirs =
    nextBpmnFile === undefined || upstream === undefined ? undefined : files?.get(nextBpmnFile);
  // A new diagram whose process the new head gave a diagram (another path or the same): the
  // user picks which one stays, never a comparison against a missing base.
  const meanwhile =
    read === undefined || created === undefined || upstream === undefined
      ? undefined
      : diagramMeanwhile({
          ours: nextBpmnFile,
          theirs: process?.bpmnFile,
          loaded: processBpmnFile(loadedCompiled, input.processKey),
          files,
        });
  const change =
    read === undefined || nextBpmnFile === undefined || meanwhile !== undefined
      ? undefined
      : diagramRebase({
          path: nextBpmnFile,
          base: loadedBpmn,
          mine: read.mine ?? loadedBpmn,
          theirs,
        });

  const cancel = () => {
    setDismissed(upstreamKey);
    setDrawn(undefined);
  };
  // "Aktualisieren" picked while a link change is still applying: the dialog is closed, and the
  // update waits for the change. A head that moved on meanwhile asks again.
  const [deferred, setDeferred] = useState<{
    readonly key: string;
    readonly choice: DiagramChoice;
  }>();
  const choose = (choice: DiagramChoice) => {
    if (upstream === undefined || diagram === undefined) return;
    if (meanwhile !== undefined && choice === "theirs") {
      // The head's diagram: the page edits it as any other; the new drawing and its links go.
      links.reset();
      update(tookHeadsDiagram({ commit: upstream, xml: meanwhile.xml }));
      setDrawn(undefined);
      return;
    }
    // A link change still applying would be dropped by the move's reload (as for a late save
    // answer): the update runs once it has applied, so `carry` takes it along.
    if (links.applying) {
      if (upstreamKey !== undefined) setDeferred({ key: upstreamKey, choice });
      return;
    }
    setDeferred(undefined);
    // The link changes apply again on the new head, with the drawing that stays: carried before the
    // commit moves, in the same turn. "Mein neues Diagramm" (or no diagram meanwhile):
    // `setProcessBpmn` with them, at a free path of the new head (moved with the commit, so the
    // next load of the working copy names that path).
    links.carry(readDrawing);
    update(
      movedToHead({
        commit: upstream,
        theirs,
        choice,
        drawingDirty,
        movedPath:
          created !== undefined && nextBpmnFile !== created.path ? nextBpmnFile : undefined,
      }),
    );
    setDrawn(undefined);
  };
  const chooseAgain = useRef(choose);
  chooseAgain.current = choose;
  useEffect(() => {
    if (deferred === undefined) return;
    if (deferred.key !== upstreamKey) setDeferred(undefined);
    else if (!links.applying) chooseAgain.current(deferred.choice);
  }, [deferred, upstreamKey, links.applying]);

  return {
    upstream,
    open: ready && deferred === undefined,
    diagram: change,
    meanwhile,
    reopen,
    cancel,
    choose,
  };
}

/** The `.bpmn` the process of `key` in `compiled` names. */
export function processBpmnFile(
  compiled: Compiled | undefined,
  key: ProcessKey,
): string | undefined {
  const element = compiled === undefined ? undefined : findElement(compiled.model, key);
  return element?.kind === "process" ? element.bpmnFile : undefined;
}
