/**
 * The drawing that follows a step's link to a process (ADR-0048): once the link applied, its task is
 * drawn as a call activity, or as before (`redrawForCalls`, the rule), as one command of the
 * modeler. Without a canvas nothing is drawn; a canvas still loading its diagram (its first
 * import, or the one after a language switch) draws it afterwards. The save waits for that
 * (`PendingRedraws`, kept by the page): it would have the link without its drawing.
 */
import type { BpmnModelerHandle, BpmnTaskType } from "@c4visual/diagram-ui";
import type { ProcessKey } from "@c4visual/model";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import { type LoadedStep, redrawForCalls } from "./call-activity";

/**
 * The redraws of links that applied while the modeler had no diagram: they wait for its import, and
 * once it is reported they are due.
 */
export type PendingRedraws = "none" | "waiting" | "due";

/** A link change to draw; `xml` is the diagram it was made on. */
interface WaitingRedraw {
  readonly calls: ProcessKey | null;
  readonly wasCalling: boolean;
  readonly xml: string;
}

export interface CallRedraws {
  /** The link of task `id` changed to `calls`; `wasCalling`: it had one before. */
  readonly redraw: (id: string, calls: ProcessKey | null, wasCalling: boolean) => void;
  /** The modeler reported a change: after an import, the waiting redraws are due. */
  readonly reported: () => void;
  /** The diagram could not be loaded: the links are saved without a drawing. */
  readonly failed: () => void;
}

export function useCallRedraws(input: {
  readonly modeler: RefObject<BpmnModelerHandle | null>;
  /** The diagram the modeler draws; `undefined`: there is nothing to draw on. */
  readonly xml: string | undefined;
  /** How the step and its task were in the loaded commit. */
  readonly loadedStep: (id: string) => LoadedStep;
  /** Kept by the page, whose save waits for them. */
  readonly redraws: PendingRedraws;
  readonly onRedraws: (redraws: PendingRedraws) => void;
}): CallRedraws {
  const { modeler, xml, redraws, onRedraws } = input;
  const waiting = useRef(new Map<string, WaitingRedraw>());
  const importFailed = useRef(false);
  // Per task, what a cleared link gives back; gone with the drawing ("Verwerfen").
  const typesBefore = useRef(new Map<string, BpmnTaskType>());
  // "Verwerfen" and "Fassung aus <ref>" mount a new editor: nothing waits there.
  useEffect(() => () => onRedraws("none"), [onRedraws]);

  // A plain function of the render: a link that applies later is drawn as things stood at its pick.
  const redraw = (id: string, calls: ProcessKey | null, wasCalling: boolean) => {
    const earlier = waiting.current.get(id);
    const loading = modeler.current?.isLoaded() !== true;
    if (loading || earlier !== undefined) {
      if (xml === undefined || importFailed.current) return;
      // Several changes of one task count as one, from the first one's link to the last one's.
      waiting.current.set(id, { calls, wasCalling: earlier?.wasCalling ?? wasCalling, xml });
      if (loading) onRedraws("waiting");
      return;
    }
    const next = redrawForCalls({
      current: modeler.current?.elementType(id),
      before: typesBefore.current.get(id),
      calls,
      wasCalling,
      loaded: input.loadedStep(id),
    });
    if (next.before !== undefined) typesBefore.current.set(id, next.before);
    if (next.type !== undefined) modeler.current?.retypeTask(id, next.type);
  };

  // After the import's own render, not in its report: the modeler counts a command as the user's
  // only from then on (`BpmnModelerHandle.retypeTask`).
  const drawWaiting = useRef(() => {});
  drawWaiting.current = () => {
    const due = [...waiting.current];
    waiting.current.clear();
    for (const [id, change] of due) {
      // Another version of the diagram ("Aktualisieren") keeps its own drawing (ADR-0025).
      if (change.xml === xml) redraw(id, change.calls, change.wasCalling);
    }
  };
  useEffect(() => {
    if (redraws !== "due") return;
    onRedraws("none");
    drawWaiting.current();
  }, [redraws, onRedraws]);

  const reported = useCallback(() => {
    importFailed.current = false;
    if (waiting.current.size > 0 && modeler.current?.isLoaded() === true) onRedraws("due");
  }, [modeler, onRedraws]);
  const failed = useCallback(() => {
    importFailed.current = true;
    waiting.current.clear();
    onRedraws("none");
  }, [onRedraws]);
  return { redraw, reported, failed };
}
