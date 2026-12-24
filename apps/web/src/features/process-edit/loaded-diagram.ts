/**
 * What the process editor edits: the diagram as loaded from a commit, the compile of that commit,
 * and the new diagram of a process that has none.
 */

import type { CompanyModel, Process } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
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

/**
 * The diagram the modeler edits. It follows a new commit of the ref only while nothing is
 * unsaved, so a commit by someone else never replaces the drawing under the user's hands; the
 * rebase dialog moves it on to the new head (the setter). It never goes back from the page's own
 * commit to the commit that one was made on (`own`): the ref's refetch still names the old head
 * for a moment after the page moved, while changes kept for the move wait for its files.
 */
export function useLoadedDiagram(
  commit: string | undefined,
  xml: string | undefined,
  dirty: boolean,
  own: OwnCommit | undefined,
): [LoadedDiagram | undefined, (diagram: LoadedDiagram | undefined) => void] {
  const [diagram, setDiagram] = useState<LoadedDiagram>();
  useEffect(() => {
    if (commit === undefined || xml === undefined) return;
    setDiagram((current) =>
      current !== undefined &&
      (dirty ||
        current.base !== undefined ||
        (current.commit === commit && current.xml === xml) ||
        (current.commit === own?.to && commit === own.from))
        ? current
        : { commit, xml },
    );
  }, [commit, xml, dirty, own]);
  return [diagram, setDiagram];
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
 * loaded one (`committedDiagram`).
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
