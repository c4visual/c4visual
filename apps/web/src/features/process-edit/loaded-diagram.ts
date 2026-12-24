/**
 * What the process editor edits, as one state (`PageDiagram`) and its transitions: the diagram as
 * loaded from a commit, the page's own commit while the ref catches up, which modeler is mounted
 * and whether its drawing changed, and where a new diagram goes. Discarding, an own commit and
 * a rebase each change several of these at once, so each is one pure function here; the page, the
 * save (`use-process-save.ts`) and the rebase (`use-process-rebase.ts`) only choose which. A
 * transition that changes nothing answers the same state, so nothing renders for it.
 *
 * Beside it, the compile of the loaded commit and the new diagram of a process that has none.
 */

import type { CompanyModel, Process } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { APP_VERSION } from "../../lib/version";
import { type Compiled, compiledQuery } from "../views/compiled";
import { diagramEntry, type ExistingFiles, type NewDiagram, newDiagram } from "./new-diagram";

/** The diagram the modeler edits: the `.bpmn` text of the commit it was loaded from. */
export interface LoadedDiagram {
  readonly commit: string;
  /** What the modeler imported: after a rebase that keeps "Meine Fassung", the old commit's. */
  readonly xml: string;
  /**
   * The `.bpmn` the drawing is compared with when it is not `xml`: after a rebase that keeps
   * "Meine Fassung", the new head's file, as the save diffs. The save bar's counts,
   * the 'neu' chips and the orphan check (`Drawing.base`) use it, and "Verwerfen" loads it.
   */
  readonly base?: string;
}

/** The page's own commit (`to`), answered after its dialog was closed, and its parent (`from`). */
export interface OwnCommit {
  readonly from: string;
  readonly to: string;
}

/** What the page edits. */
export interface PageDiagram {
  /** The loaded diagram; none before the first load. */
  readonly diagram: LoadedDiagram | undefined;
  /**
   * The page's own commit, answered after its dialog was closed, and the commit it was made on:
   * neither is a newer head of someone else's while the page moves to it, and the page never
   * follows the ref back from the one to the other while the refetch catches up.
   */
  readonly ownCommit: OwnCommit | undefined;
  /** The mounted modeler (its key): another one imports the loaded diagram again. */
  readonly generation: number;
  /** The modeler's drawing differs from the one it imported (its `onChange`). */
  readonly modelerDirty: boolean;
  /** False once the user took the diagram the process got meanwhile: the new one is dropped. */
  readonly ownDiagram: boolean;
  /** Where a rebase moved the new diagram: another process of the new head took its path. */
  readonly movedPath: string | undefined;
  /**
   * The path of a new diagram whose first commit the page moved to: from then on the page edits the
   * committed file as any other.
   */
  readonly committedPath: string | undefined;
}

export type PageDiagramChange = (page: PageDiagram) => PageDiagram;

export const NOTHING_LOADED: PageDiagram = {
  diagram: undefined,
  ownCommit: undefined,
  generation: 0,
  modelerDirty: false,
  ownDiagram: true,
  movedPath: undefined,
  committedPath: undefined,
};

/** The page's diagram, and how to change it: with one of the transitions below. */
export function usePageDiagram(): [PageDiagram, (change: PageDiagramChange) => void] {
  return useState(NOTHING_LOADED);
}

/** A diagram that imported `xml` and is compared with `theirs`, the file of `commit`. */
function kept(commit: string, xml: string, theirs: string | undefined): LoadedDiagram {
  return { commit, xml, ...(theirs === undefined || theirs === xml ? {} : { base: theirs }) };
}

/**
 * The ref's head is `commit` with `xml`: the page follows it only while nothing is unsaved
 * (`dirty`), so a commit by someone else never replaces the drawing under the user's hands (the
 * rebase dialog moves it on). It never goes back from the page's own commit to the one that was
 * made on: the ref's refetch still names the old head for a moment after the page moved, while
 * changes kept for the move wait for its files.
 */
export function followed(head: {
  readonly commit: string;
  readonly xml: string;
  readonly dirty: boolean;
}): PageDiagramChange {
  const { commit, xml, dirty } = head;
  return (page) => {
    const { diagram, ownCommit } = page;
    if (
      diagram !== undefined &&
      (dirty ||
        diagram.base !== undefined ||
        (diagram.commit === commit && diagram.xml === xml) ||
        (diagram.commit === ownCommit?.to && commit === ownCommit.from))
    ) {
      return page;
    }
    return { ...page, diagram: { commit, xml } };
  };
}

/** The generated diagram opens. */
export function opened(diagram: LoadedDiagram): PageDiagramChange {
  return (page) => ({ ...page, diagram });
}

/** The modeler reported whether its drawing differs from the one it imported. */
export function drew(dirty: boolean): PageDiagramChange {
  return (page) => (page.modelerDirty === dirty ? page : { ...page, modelerDirty: dirty });
}

/**
 * "Verwerfen": another modeler imports the loaded diagram. After a rebase that kept "Meine Fassung"
 * that is the new head's (`base`): the one remount imports it, never the old commit's first. A
 * `generated` diagram goes, and its path with it.
 */
export function discarded(options: { readonly generated: boolean }): PageDiagramChange {
  return (page) => {
    const { diagram } = page;
    const next = { ...page, generation: page.generation + 1, modelerDirty: false };
    if (options.generated) return { ...next, movedPath: undefined, diagram: undefined };
    return diagram?.base === undefined
      ? next
      : { ...next, diagram: { commit: diagram.commit, xml: diagram.base } };
  };
}

/** The page's own commit was answered: it is no newer head of someone else's. */
export function ownCommitAnswered(own: OwnCommit): PageDiagramChange {
  return (page) => ({ ...page, ownCommit: own });
}

/**
 * The page's own commit is the ref's head, or the ref really moved: from here on every other head is
 * a move, also back to the commit the own one was made on.
 */
export function ownCommitSettled(page: PageDiagram): PageDiagram {
  return page.ownCommit === undefined ? page : { ...page, ownCommit: undefined };
}

/**
 * The page moves to its own commit. `theirs` is the `.bpmn` that commit has; `keepsCanvas`: the
 * canvas is the user's, so it stays, unsaved against that file, and is never replaced by an import
 * of the commit. `createdPath`: the commit was a new diagram's first, at this path.
 */
export function movedToOwnCommit(move: {
  readonly commit: string;
  readonly theirs: string | undefined;
  readonly keepsCanvas: boolean;
  readonly createdPath: string | undefined;
}): PageDiagramChange {
  const { commit, theirs, keepsCanvas, createdPath } = move;
  return (page) => {
    if (page.diagram === undefined) return page;
    return {
      ...page,
      committedPath: createdPath ?? page.committedPath,
      diagram:
        keepsCanvas || theirs === undefined
          ? kept(commit, page.diagram.xml, theirs)
          : { commit, xml: theirs },
    };
  };
}

/**
 * "Aktualisieren": the page moves to the ref's new head. `theirs` is the head's `.bpmn` there, if it
 * has one. A changed drawing stays in its modeler ("mine": the save bar counts against the head's
 * file, as the save diffs) or goes ("theirs": another modeler imports the head's); without one the
 * same modeler takes the head's diagram. `movedPath`: a new diagram's path on that head, when it is
 * another one.
 */
export function movedToHead(move: {
  readonly commit: string;
  readonly theirs: string | undefined;
  readonly choice: "mine" | "theirs";
  readonly drawingDirty: boolean;
  readonly movedPath: string | undefined;
}): PageDiagramChange {
  const { commit, choice, drawingDirty } = move;
  return (page) => {
    if (page.diagram === undefined) return page;
    const { xml } = page.diagram;
    const theirs = move.theirs ?? xml;
    const next = { ...page, movedPath: move.movedPath ?? page.movedPath };
    if (!drawingDirty) return { ...next, diagram: { commit, xml: theirs } };
    if (choice === "mine") return { ...next, diagram: kept(commit, xml, theirs) };
    return {
      ...next,
      generation: page.generation + 1,
      modelerDirty: false,
      diagram: { commit, xml: theirs },
    };
  };
}

/** "Diagramm aus <ref>": the page edits the diagram the process got meanwhile, the new one goes. */
export function tookHeadsDiagram(diagram: LoadedDiagram): PageDiagramChange {
  return (page) => ({
    ...page,
    ownDiagram: false,
    generation: page.generation + 1,
    modelerDirty: false,
    diagram,
  });
}

/**
 * The compile of the commit the editor loaded: the ref's compile while it is that commit, else
 * that commit's own (by commit id), so a ref that moved on while changes are unsaved does not
 * change what the working copy is compared with. The ref's compile until a diagram is loaded.
 */
export function useLoadedCompiled(
  head: Compiled | undefined,
  commit: string | undefined,
): Compiled | undefined {
  const moved = commit !== undefined && head !== undefined && head.commit !== commit;
  // The ref's compile of that commit, kept while the commit's own compile loads.
  const seen = useRef<Compiled | undefined>(undefined);
  if (head !== undefined && head.commit === commit) seen.current = head;
  const own = useQuery({ ...compiledQuery(commit ?? ""), enabled: moved });
  if (commit === undefined || !moved) return head;
  if (own.data?.commit === commit) return own.data;
  return seen.current?.commit === commit ? seen.current : undefined;
}

/**
 * The new diagram of a process without BPMN and without steps (`diagramEntry` "create"), decided
 * once per page, once `files` (the loaded commit's) are there: a commit by someone else meanwhile
 * never swaps the drawing under the user's hands. Only its path moves, when "Aktualisieren" finds
 * it taken on the new head (`moved`). The page drops it once its first commit is the
 * loaded one (`PageDiagram.committedPath`).
 */
export function useNewDiagram(
  model: CompanyModel | undefined,
  process: Process | undefined,
  files: ExistingFiles | undefined,
  /** Where a rebase moved it (`rebasedDiagramPath`), when not where it was decided. */
  moved: string | undefined,
): NewDiagram | undefined {
  const decided = useRef<{ readonly diagram: NewDiagram | undefined }>(undefined);
  if (decided.current === undefined && model !== undefined && process !== undefined) {
    if (diagramEntry(process) !== "create") decided.current = { diagram: undefined };
    else if (files !== undefined) {
      decided.current = { diagram: newDiagram(process, model, APP_VERSION, files) };
    }
  }
  const diagram = decided.current?.diagram;
  return useMemo(
    () => (diagram === undefined || moved === undefined ? diagram : { ...diagram, path: moved }),
    [diagram, moved],
  );
}
