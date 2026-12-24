// The bpmn-js modeler stubbed for the process editor's page tests (bpmn-js needs SVG layout that
// jsdom lacks; diagram-ui tests it). It records its props, hands out a handle (`saveXML` answers
// the drawing a test set, `modelerSurface.drawn`, else the XML it mounted with, and records its
// options; while `modelerSurface.unreadable` is set it rejects; `zoom(step)` multiplies the zoom by 1.25 per step, `fit()` sets `modelerSurface.fitZoom`,
// both reported through `onZoomChange`; `elementType` answers from `modelerSurface.types` and
// `retypeTask` records its calls there and answers true, without a report) and, like the real view,
// reports its import (one `onChange`, not dirty, and its zoom, 1) once it is mounted, not when it first renders; while
// `modelerSurface.importing` is set, only once that settles (the real view loads bpmn-js and
// imports the diagram first). Like the real view, `isLoaded` and `focusCanvas` answer false until the
// import is reported (then `focusCanvas` focuses the figure), `elementType` has no type and
// `retypeTask` draws nothing; a `retypeTask` inside that report is an error, for the real view would
// not count it as a change. `reimport()` loads the diagram again, as a language switch does. A test file mocks `@c4visual/diagram-ui` with it:
//
//   vi.mock("@c4visual/diagram-ui", async (importOriginal) => ({
//     ...(await importOriginal<typeof import("@c4visual/diagram-ui")>()),
//     BpmnModelerView: (await import("./modeler-stub")).StubModeler,
//   }));
import type { BpmnModelerViewProps, BpmnTaskType } from "@c4visual/diagram-ui";
import { useEffect, useImperativeHandle, useRef } from "react";
import { until } from "./settle";

export const modelerSurface = {
  /** The props of the last render. */
  modeler: undefined as BpmnModelerViewProps | undefined,
  /** How often a modeler was mounted: Verwerfen mounts a new one. */
  mounts: 0,
  /** The ids `scrollTo` was called with, in order. */
  scrolled: [] as string[],
  /** What `saveXML` answers once set: the drawing after a change on the canvas. */
  drawn: undefined as string | undefined,
  /** While true, `saveXML` rejects: the drawing cannot be read. */
  unreadable: false,
  /** The options of every `saveXML` call, in order. */
  reads: [] as ({ readonly keepLabelEdit?: boolean } | undefined)[],
  /** The zoom now (1 is 100 %). */
  zoom: 1,
  /** The steps of every `zoom` call, in order. */
  zoomSteps: [] as number[],
  /** How often `fit` was called. */
  fits: 0,
  /** The zoom `fit` sets. */
  fitZoom: 0.8,
  /** While set, a modeler that mounts reports its import only once this settles. */
  importing: undefined as Promise<void> | undefined,
  /** Starts the mounted modeler's import again; the diagram is gone until it is reported. */
  reimport: () => {},
  /** What `elementType` answers, by element id; `retypeTask` sets it. */
  types: new Map<string, string>(),
  /** The calls of `retypeTask`, in order. */
  retyped: [] as { readonly id: string; readonly type: BpmnTaskType }[],
};

const mounted = new Set<() => void>();

/** Forgets the last modeler (call before rendering the page). */
export function resetModeler(): void {
  modelerSurface.modeler = undefined;
  modelerSurface.mounts = 0;
  modelerSurface.scrolled = [];
  modelerSurface.drawn = undefined;
  modelerSurface.unreadable = false;
  modelerSurface.reads = [];
  modelerSurface.zoom = 1;
  modelerSurface.zoomSteps = [];
  modelerSurface.fits = 0;
  modelerSurface.fitZoom = 0.8;
  modelerSurface.importing = undefined;
  modelerSurface.reimport = () => {};
  modelerSurface.types = new Map();
  modelerSurface.retyped = [];
}

/** The props of the last render; throws while none rendered. */
export function modeler(): BpmnModelerViewProps {
  if (modelerSurface.modeler === undefined) throw new Error("the modeler did not render");
  return modelerSurface.modeler;
}

export function StubModeler(props: BpmnModelerViewProps) {
  modelerSurface.modeler = props;
  const first = useRef(props);
  const latest = useRef(props);
  latest.current = props;
  const figure = useRef<HTMLElement>(null);
  const imported = useRef(false);
  const reporting = useRef(false);
  const setZoom = (zoom: number) => {
    modelerSurface.zoom = zoom;
    latest.current.onZoomChange?.(zoom);
  };
  useImperativeHandle(props.ref, () => ({
    saveXML: async (options?: { readonly keepLabelEdit?: boolean }) => {
      modelerSurface.reads.push(options);
      if (modelerSurface.unreadable) throw new Error("the drawing cannot be read");
      return modelerSurface.drawn ?? first.current.xml;
    },
    scrollTo: (id: string) => {
      modelerSurface.scrolled.push(id);
      return true;
    },
    focusCanvas: () => {
      if (!imported.current) return false;
      figure.current?.focus();
      return true;
    },
    zoom: (step: number) => {
      modelerSurface.zoomSteps.push(step);
      setZoom(modelerSurface.zoom * 1.25 ** step);
      return true;
    },
    fit: () => {
      modelerSurface.fits += 1;
      setZoom(modelerSurface.fitZoom);
      return true;
    },
    zoomLevel: () => modelerSurface.zoom,
    isLoaded: () => imported.current,
    elementType: (id: string) => (imported.current ? modelerSurface.types.get(id) : undefined),
    retypeTask: (id: string, type: BpmnTaskType) => {
      if (reporting.current) throw new Error("retypeTask inside the report of an import");
      if (!imported.current) return false;
      modelerSurface.retyped.push({ id, type });
      modelerSurface.types.set(id, type);
      return true;
    },
  }));
  useEffect(() => {
    let current = true;
    const report = () => {
      if (!current) return;
      imported.current = true;
      modelerSurface.mounts += 1;
      reporting.current = true;
      latest.current.onChange?.({ dirty: false, flowNodeIds: [], laneIds: [] });
      reporting.current = false;
      latest.current.onZoomChange?.(modelerSurface.zoom);
      for (const notify of [...mounted]) notify();
    };
    const start = () => {
      imported.current = false;
      const importing = modelerSurface.importing;
      if (importing === undefined) report();
      else void importing.then(report);
    };
    modelerSurface.reimport = start;
    start();
    return () => {
      current = false;
    };
  }, []);
  return <figure ref={figure} tabIndex={-1} data-testid="bpmn-modeler" aria-label={props.label} />;
}

/**
 * Waits until the modeler has mounted `count` times since `resetModeler` (and reported its
 * import), not only rendered: a drawing reported before that is overwritten by the import's
 * report, so nothing is unsaved. The page loads the modeler lazily; only the test's
 * timeout bounds the wait.
 */
export function modelerMounted(count = 1): Promise<void> {
  return until(
    () =>
      new Promise<void>((resolve) => {
        const check = () => {
          if (modelerSurface.mounts < count) return;
          mounted.delete(check);
          resolve();
        };
        mounted.add(check);
        check();
      }),
  );
}
