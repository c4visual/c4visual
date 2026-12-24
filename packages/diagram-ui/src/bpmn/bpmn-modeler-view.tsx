/// <reference path="./css.d.ts" />
import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "bpmn-js/dist/assets/bpmn-font/css/bpmn.css";
import "./bpmn-view.css";
import "./bpmn-modeler.css";
// Types only: the Modeler's code loads on first use (`loadModeler`), never with this module.
import type Modeler from "bpmn-js/lib/Modeler";
import { is } from "bpmn-js/lib/util/ModelUtil";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import type { Translate } from "../canvas/vocabulary";
import { firstTask, isFlowNodeShape, isLaneShape } from "./diagram-nodes";
import { fitBesidePalette, overlayArea, scrollBesidePalette } from "./modeler-fit";
import type {
  CommandStackChangedEvent,
  CommandStackService,
  ContextPadOpenEvent,
  ContextPadService,
  DefinitionsObject,
  DirectEditingService,
  ModelerCanvas,
  ModelerEventBus,
  RetypeableElement,
  SchedulerService,
  SelectionChangedEvent,
  SelectionService,
  Viewbox,
  ViewboxChangedEvent,
} from "./modeler-services";
import { modelerTranslateModule } from "./modeler-translate";
import { type BpmnImportedDiagram, useBpmnOverlayLayer } from "./overlay-layer";
import { RETYPE_ACTIVITY, RetypeActivityHandler } from "./retype-activity";
import type {
  BpmnModelerChange,
  BpmnModelerHandle,
  BpmnModelerViewProps,
  BpmnTaskInfoMap,
  BpmnTaskType,
} from "./types";
import { bpmnRendererOptions, bpmnTextRendererOptions } from "./viewer-options";
import type {
  BpmnJsInstance,
  CanvasService,
  ElementRegistryService,
  ViewerElement,
  ZoomScrollService,
} from "./viewer-services";

/** `exporter` of every `.bpmn` the modeler saves (ADR-0025). */
export const BPMN_EXPORTER = "C4visual";

/**
 * The drawing of a modeler a language switch replaced, for the next one: the XML with the user's
 * unsaved changes (`undefined` when it had none, so the next modeler imports `from` as it is),
 * the plane shown (its root's id), the viewbox on it and the selection. `from` is the `xml` prop
 * the drawing started from.
 */
interface CarriedDrawing {
  readonly from: string;
  readonly xml: string | undefined;
  readonly root: string | undefined;
  readonly viewbox: Viewbox;
  readonly selected: readonly string[];
}

const NO_TASKS: BpmnTaskInfoMap = {};
const NO_IDS: readonly string[] = [];

/**
 * The bpmn-js Modeler, loaded on first use: apps that only show diagrams (BpmnView) never load
 * its code. `test/bpmn-modeler-view.test.tsx` fails on a static import of it anywhere in `src`.
 */
function loadModeler(): Promise<typeof Modeler> {
  return import("bpmn-js/lib/Modeler").then((module) => module.default);
}

/**
 * The first fit (`fitBesidePalette`): the whole diagram beside the palette, or below `minFitZoom`
 * the start at the first task. False while the canvas has no size.
 */
function firstFit(
  modeler: Modeler,
  canvas: CanvasService,
  host: HTMLElement,
  minFitZoom: number | undefined,
): boolean {
  const first = firstTask(modeler.get<ElementRegistryService>("elementRegistry"), canvas);
  return fitBesidePalette(canvas, host, minFitZoom, first);
}

/**
 * Scrolls to an element at the current zoom: into a canvas area beside the palette and the
 * watermark (`scrollBesidePalette`), or, where that does not apply (no size or overlays
 * yet, a root), with diagram-js's own scroll.
 */
function scrollIntoView(modeler: Modeler, host: HTMLElement | null, element: ViewerElement): void {
  if (host !== null && scrollBesidePalette(modeler.get<CanvasService>("canvas"), host, element)) {
    return;
  }
  modeler.get<ModelerCanvas>("canvas").scrollToElement(element);
}

/**
 * The handle's `scrollTo`: `scrollIntoView`, then the element's context pad with it, at
 * once when the pad is open for it, else when it opens (`pending` names the element until then).
 */
function scrollToElement(
  modeler: Modeler,
  host: HTMLElement | null,
  element: ViewerElement,
  pending: { current: string | undefined },
): void {
  scrollIntoView(modeler, host, element);
  if (modeler.get<ContextPadService>("contextPad").isOpen(element)) {
    pending.current = undefined;
    scrollWithContextPad(modeler, host, element.id);
  } else pending.current = element.id;
}

/** The scheduler task of the scroll to a context pad: a later one replaces a waiting one. */
const PAD_SCROLL = "C4visual#scrollToContextPad";

/**
 * Scrolls the element of a `scrollTo` again once its context pad is drawn, so the pad shows whole
 * beside it: the element and the pad together are scrolled into a free area as one box
 * (`scrollBesidePalette`), which leaves them where they are when both already show. Through
 * diagram-js's scheduler, after the pad's own placement; nothing when no pad is drawn (hidden,
 * jsdom) or the scroll is diagram-js's own to do.
 */
function scrollWithContextPad(modeler: BpmnJsInstance, host: HTMLElement | null, id: string): void {
  if (host === null) return;
  void modeler.get<SchedulerService>("scheduler").schedule(() => {
    const element = modeler.get<ElementRegistryService>("elementRegistry").get(id);
    const pad = overlayArea(host, ".djs-context-pad.open");
    if (element === undefined || pad === undefined) return;
    scrollBesidePalette(modeler.get<CanvasService>("canvas"), host, element, pad);
  }, PAD_SCROLL);
}

/**
 * A BPMN process in the bpmn-js Modeler (default modules only, ADR-0025, with the `ui` texts as
 * its translate service) with the badges, finding chips, markers and legend of BpmnView, which
 * follow the diagram as it is drawn. A language switch creates a new Modeler with the drawing.
 *
 * Presentation only: `tasks` carries the resolved labels, `selection` is controlled when passed
 * (the view reports the user's selections through `onSelect` and shows the prop; left out, the
 * Modeler keeps its own selection), and `onChange` reports
 * after each import and command whether the drawing differs from the imported XML and which flow
 * nodes and lanes it has. The handle (`ref`) serialises the diagram for a save (`saveXML`),
 * scrolls to an element (`scrollTo`), moves keyboard focus to the canvas (`focusCanvas`), zooms
 * (`zoom`, `fit`, `zoomLevel`), says whether a diagram is loaded (`isLoaded`), reads and changes a
 * task's type (`elementType`, `retypeTask`), and
 * `onZoomChange` reports the zoom, so a page can draw its own zoom controls. The XML is imported
 * again only when `xml` changes. The bpmn.io watermark stays visible (bpmn.io license, ADR-0014).
 */
export function BpmnModelerView({
  ref,
  xml,
  tasks = NO_TASKS,
  highlighted = NO_IDS,
  selection,
  onSelect,
  onChange,
  onZoomChange,
  onError,
  legend = true,
  label,
  exporterVersion,
  minFitZoom,
  className,
}: BpmnModelerViewProps) {
  const { t, i18n } = useTranslation("ui");
  const language = i18n.resolvedLanguage ?? i18n.language;
  // The Modeler's texts in the current language: a language switch creates a new modeler.
  const modelerT = useMemo<Translate>(() => {
    const fixed = i18n.getFixedT(language, "ui") as unknown as Translate;
    return (key, options) => String(fixed(key, options));
  }, [i18n, language]);
  const hostRef = useRef<HTMLDivElement>(null);
  const keyboardHintId = useId();
  const canvasLabel = label ?? t("bpmn.diagram");
  const importChain = useRef<Promise<void>>(Promise.resolve());
  /**
   * A fit that waits for the canvas to get a size: the first one (`first`, with `minFitZoom`) or
   * the whole diagram the handle's `fit()` asked for (`whole`).
   */
  const fitPending = useRef<"first" | "whole" | undefined>(undefined);
  /** The element `scrollTo` named while the first fit was pending: shown once it has happened. */
  const scrollPending = useRef<string | undefined>(undefined);
  /**
   * The element `scrollTo` went to while its context pad was not open yet: when the pad opens for
   * it (the process editor selects it next), the pad is scrolled in too. Any pad that
   * opens ends the wait.
   */
  const padPending = useRef<string | undefined>(undefined);
  /** `minFitZoom` for the first fit, read when it happens (as BpmnView's). */
  const initialMinimum = useRef(minFitZoom);
  useLayoutEffect(() => {
    initialMinimum.current = minFitZoom;
  });
  /** A diagram has been shown: a later import (after a save) keeps the user's viewbox. */
  const shown = useRef(false);
  /** Set while an import runs: its selection and command stack events are not the user's. */
  const importing = useRef(false);
  /** Cleared on unmount, so the modeler's cleanup can tell it from a language switch. */
  const mounted = useRef(false);
  /**
   * The modeler whose last import succeeded, while it lives: the one the handle acts on. A ref, so
   * the handle works from the first `onChange` on, before the view has rendered `diagram` (the
   * page's deep link scrolls there).
   */
  const loaded = useRef<Modeler | null>(null);
  /** The `xml` prop of the last import. */
  const importedXml = useRef<string | undefined>(undefined);
  /** The modeler of the current language: an import into one a switch replaced has no effect. */
  const active = useRef<Modeler | null>(null);
  /**
   * The drawing a language switch carries to the next modeler (see `CarriedDrawing`), kept until
   * an import has shown it: another switch may replace that modeler while it imports.
   */
  const carried = useRef<CarriedDrawing | null>(null);
  /** The current diagram holds unsaved changes of a modeler a language switch replaced. */
  const carriedDirty = useRef(false);
  /**
   * The redraws `retypeTask` was asked for during a label edit, by element id: a command would end
   * the edit, so they run once the user has ended it. Until then the drawing counts as changed.
   */
  const waitingRedraws = useRef(new Map<string, BpmnTaskType>());
  /** Set while the view applies `selection`: that selection event is not the user's. */
  const applying = useRef(false);
  /** The selection the parent knows: last reported by `onSelect` or applied from the prop. */
  const reported = useRef<string | null>(null);
  // The latest callbacks, so new function props never re-create the modeler or re-import.
  const callbacks = useRef({ onSelect, onChange, onZoomChange, onError });
  useLayoutEffect(() => {
    callbacks.current = { onSelect, onChange, onZoomChange, onError };
  });
  /** The zoom `onZoomChange` reported last, so panning at the same zoom reports nothing. */
  const reportedZoom = useRef<number | undefined>(undefined);

  const [modeler, setModeler] = useState<Modeler | null>(null);
  const [diagram, setDiagram] = useState<BpmnImportedDiagram | null>(null);
  const [failed, setFailed] = useState(false);
  /** Counts the user's selection changes, so the controlled selection is applied again. */
  const [userSelections, setUserSelections] = useState(0);

  // Keyboard activation of an overlay's focus button selects its element (clicks are bpmn-js's
  // own: the layer leaves them alone in the modeler). Activating the button of the element that
  // is already the selection moves focus to the canvas, where the shortcuts act on it.
  const selectElement = (id: string) => {
    if (diagram === null) return;
    const element = registryOf(diagram).get(id);
    if (element === undefined) return;
    const service = diagram.instance.get<SelectionService>("selection");
    const selected = service.get();
    if (selected.length === 1 && selected[0] === element) {
      diagram.instance.get<ModelerCanvas>("canvas").focus();
      return;
    }
    service.select(element);
  };
  // Overlays, markers, focus buttons for every selectable element, legend: shared with BpmnView.
  const layer = useBpmnOverlayLayer(diagram, {
    tasks,
    highlighted,
    onTaskSelect: selectElement,
    selectable: true,
  });

  // Declared before the modeler's effect, so on unmount this cleanup runs first.
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // One modeler per mounted view and language, created once its code has loaded. A language
  // switch creates a new one (bpmn-js reads its texts once): it imports the drawing of the old
  // one, with the user's unsaved changes, viewbox and selection; the undo history is lost.
  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    let live = true;
    let instance: Modeler | undefined;
    let observer: ResizeObserver | undefined;
    loadModeler().then(
      (ModelerClass) => {
        if (!live) return;
        const created = new ModelerClass({
          container: host,
          bpmnRenderer: bpmnRendererOptions,
          textRenderer: bpmnTextRendererOptions,
          additionalModules: [modelerTranslateModule(modelerT)],
        });
        instance = created;
        created
          .get<CommandStackService>("commandStack")
          .registerHandler(RETYPE_ACTIVITY, RetypeActivityHandler);
        // A view mounted while hidden (size 0) fits the diagram once it gets a size. `resized`
        // first, so the palette has switched to its columns for the new height when it is read.
        const canvas = created.get<CanvasService>("canvas");
        observer =
          typeof ResizeObserver === "undefined"
            ? undefined
            : new ResizeObserver(() => {
                canvas.resized();
                const pending = fitPending.current;
                if (pending === undefined) return;
                const fitted =
                  pending === "whole"
                    ? fitBesidePalette(canvas, host)
                    : firstFit(created, canvas, host, initialMinimum.current);
                if (!fitted) return;
                fitPending.current = undefined;
                // A `scrollTo` that came before the first fit: the fit would have undone it.
                const target = scrollPending.current;
                scrollPending.current = undefined;
                if (pending !== "first" || target === undefined) return;
                const element = created.get<ElementRegistryService>("elementRegistry").get(target);
                if (element !== undefined) scrollToElement(created, host, element, padPending);
              });
        observer?.observe(host);
        active.current = created;
        setModeler(created);
      },
      (error: unknown) => {
        if (!live) return;
        setFailed(true);
        callbacks.current.onError?.(asError(error));
      },
    );
    return () => {
      live = false;
      observer?.disconnect();
      shown.current = false;
      setDiagram(null);
      setModeler(null);
      active.current = null;
      const old = instance;
      if (old === undefined) return;
      const from = importedXml.current;
      // While an import runs, the drawing is neither the old nor the new diagram.
      const drawn = loaded.current === old && !importing.current;
      // The handle has no diagram until the next modeler's import.
      if (loaded.current === old) loaded.current = null;
      if (!mounted.current || !drawn || from === undefined) {
        old.destroy();
        return;
      }
      // A language switch: an open label edit belongs to the drawing the next modeler gets.
      endLabelEdit(old, waitingRedraws.current);
      const dirty = changeOf(old, carriedDirty.current).dirty;
      const viewbox = old.get<ModelerCanvas>("canvas").viewbox();
      const root = shownRoot(old.get<CanvasService>("canvas"));
      const selected = old
        .get<SelectionService>("selection")
        .get()
        .map(({ id }) => id);
      // Serialised with the imports: the next modeler's import waits for the XML.
      importChain.current = importChain.current.then(async () => {
        try {
          const xml = dirty ? (await old.saveXML()).xml : undefined;
          carried.current = { from, xml, root, viewbox, selected };
        } catch {
          // The next modeler imports `from`.
        } finally {
          old.destroy();
        }
      });
    };
  }, [modelerT]);

  // Import, serialised so a slow parse never overwrites a newer diagram. The first import fits
  // the diagram into the view beside the palette; later ones (the saved XML coming back) keep the
  // viewbox.
  useEffect(() => {
    const host = hostRef.current;
    if (modeler === null || host === null) return;
    let wanted = true;
    // `active` too: a language switch destroys the modeler before this effect's cleanup runs.
    const isCurrent = () => wanted && active.current === modeler;
    const run = async () => {
      if (!isCurrent()) return;
      const canvas = modeler.get<CanvasService & ModelerCanvas>("canvas");
      // They were for the diagram this import replaces.
      waitingRedraws.current.clear();
      // The drawing of the modeler a language switch replaced, unless `xml` changed meanwhile.
      if (carried.current?.from !== xml) carried.current = null;
      const carry = carried.current;
      const viewbox = carry?.viewbox ?? (shown.current ? canvas.viewbox() : undefined);
      // The viewbox belongs to the plane shown; every import shows the main plane again.
      const root = carry === null ? (shown.current ? shownRoot(canvas) : undefined) : carry.root;
      importing.current = true;
      try {
        importedXml.current = xml;
        carriedDirty.current = carry?.xml !== undefined;
        await modeler.importXML(carry?.xml ?? xml);
        if (!isCurrent()) return;
        carried.current = null;
        // A viewbox is kept only on its own plane: when the import no longer has that plane (a
        // sub-process expanded or removed), the main plane gets its first fit instead.
        if (viewbox !== undefined && showRoot(modeler, canvas, root)) canvas.viewbox(viewbox);
        else {
          fitPending.current = firstFit(modeler, canvas, host, initialMinimum.current)
            ? undefined
            : "first";
        }
        shown.current = true;
        loaded.current = modeler;
        reported.current = carry === null ? null : restoreSelection(modeler, carry.selected);
        setFailed(false);
        setDiagram({ instance: modeler });
        callbacks.current.onChange?.(changeOf(modeler, carriedDirty.current));
        reportZoom(reportedZoom, callbacks.current.onZoomChange, canvas.zoom());
      } catch (error) {
        if (!isCurrent()) return;
        carried.current = null;
        loaded.current = null;
        setDiagram(null);
        setFailed(true);
        callbacks.current.onError?.(asError(error));
      } finally {
        importing.current = false;
      }
    };
    importChain.current = importChain.current.then(run);
    return () => {
      wanted = false;
    };
  }, [modeler, xml]);

  // Name the real keyboard focus target, not only its outer figure. A group deliberately does
  // not claim a fully keyboard-operable application: default bpmn-js drawing still needs a pointer.
  useLayoutEffect(() => {
    if (diagram === null) return;
    const svg = hostRef.current?.querySelector(".djs-container > svg");
    if (svg === null || svg === undefined) return;
    svg.setAttribute("role", "group");
    svg.setAttribute("aria-label", canvasLabel);
    svg.setAttribute("aria-describedby", keyboardHintId);
  }, [diagram, canvasLabel, keyboardHintId]);

  // Per imported diagram: commands report the change, the user's selections report `onSelect`.
  useEffect(() => {
    if (diagram === null) return;
    const { instance } = diagram;
    const eventBus = instance.get<ModelerEventBus>("eventBus");
    const onCommand = ({ trigger }: CommandStackChangedEvent) => {
      if (importing.current || trigger === "clear") return;
      const waiting = waitingRedraws.current.size > 0;
      callbacks.current.onChange?.(changeOf(instance, carriedDirty.current || waiting));
    };
    // The label edit ended, by Enter, Escape or a click elsewhere: the redraws that waited for it
    // run once its own command is through. A label edit opened right after it holds them back again.
    const onLabelEditEnd = () => {
      const waiting = waitingRedraws.current;
      if (waiting.size === 0) return;
      queueMicrotask(() => {
        if (loaded.current !== instance || isEditingLabel(instance) || waiting.size === 0) return;
        // Nothing left to redraw: the drawing no longer counts as changed for it.
        if (!runRedraws(instance, waiting)) {
          callbacks.current.onChange?.(changeOf(instance, carriedDirty.current));
        }
      });
    };
    const onSelection = ({ newSelection }: SelectionChangedEvent) => {
      if (importing.current || applying.current) return;
      const id = selectedId(newSelection);
      if (id !== reported.current) {
        reported.current = id;
        callbacks.current.onSelect?.(id);
      }
      setUserSelections((count) => count + 1);
    };
    const onViewbox = ({ viewbox }: ViewboxChangedEvent) =>
      reportZoom(reportedZoom, callbacks.current.onZoomChange, viewbox.scale);
    const onContextPad = ({ current }: ContextPadOpenEvent) => {
      const pending = padPending.current;
      padPending.current = undefined;
      const { target } = current;
      if (pending === undefined || !("id" in target) || target.id !== pending) return;
      scrollWithContextPad(instance, hostRef.current, pending);
    };
    eventBus.on("commandStack.changed", onCommand);
    eventBus.on("directEditing.deactivate", onLabelEditEnd);
    eventBus.on("selection.changed", onSelection);
    eventBus.on("canvas.viewbox.changed", onViewbox);
    eventBus.on("contextPad.open", onContextPad);
    // The handle works from the import on, some milliseconds before this effect: a command of that
    // time (`retypeTask` for a link that just applied) is a change nobody has reported yet.
    if (instance.get<CommandStackService>("commandStack").canUndo()) {
      callbacks.current.onChange?.(changeOf(instance, carriedDirty.current));
    }
    return () => {
      eventBus.off("commandStack.changed", onCommand);
      eventBus.off("directEditing.deactivate", onLabelEditEnd);
      eventBus.off("selection.changed", onSelection);
      eventBus.off("canvas.viewbox.changed", onViewbox);
      eventBus.off("contextPad.open", onContextPad);
    };
  }, [diagram]);

  // The controlled selection: the prop wins after every user selection the parent did not take
  // over. A multi-selection or a selected flow reports `null`, so it stays while the prop is null.
  // Without the prop (`undefined`) the selection is uncontrolled: the Modeler keeps its own.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `userSelections` counts user selections
  useEffect(() => {
    if (diagram === null || selection === undefined) return;
    const service = diagram.instance.get<SelectionService>("selection");
    const target = selection === null ? undefined : registryOf(diagram).get(selection);
    const wanted = target !== undefined && isSelectable(target) ? target : undefined;
    const wantedId = wanted?.id ?? null;
    if (selectedId(service.get()) !== wantedId) {
      applying.current = true;
      try {
        service.select(wanted ?? null);
      } finally {
        applying.current = false;
      }
    }
    reported.current = wantedId;
  }, [diagram, selection, userSelections]);

  useImperativeHandle(
    ref,
    (): BpmnModelerHandle => ({
      async saveXML(options) {
        // Set only for the current modeler's last successful import.
        const instance = loaded.current;
        if (instance === null) throw new Error("No BPMN diagram is loaded.");
        // An open label edit belongs to the drawing that is saved; a live read leaves it open, so
        // the user can type on.
        if (options?.keepLabelEdit !== true) endLabelEdit(instance, waitingRedraws.current);
        const definitions = instance.getDefinitions() as DefinitionsObject;
        definitions.exporter = BPMN_EXPORTER;
        definitions.exporterVersion = exporterVersion;
        const { xml: saved } = await instance.saveXML({ format: true });
        if (saved === undefined) throw new Error("bpmn-js returned no XML.");
        return saved;
      },
      scrollTo(id) {
        const instance = loaded.current;
        if (instance === null) return false;
        const element = instance.get<ElementRegistryService>("elementRegistry").get(id);
        if (element === undefined) return false;
        // Without a size yet, the first fit is still to come: it scrolls here afterwards.
        if (fitPending.current === "first") scrollPending.current = id;
        scrollToElement(instance, hostRef.current, element, padPending);
        return true;
      },
      focusCanvas() {
        const instance = loaded.current;
        if (instance === null) return false;
        instance.get<ModelerCanvas>("canvas").focus();
        return true;
      },
      zoom(step) {
        const instance = loaded.current;
        if (instance === null) return false;
        instance.get<ZoomScrollService>("zoomScroll").stepZoom(step);
        return true;
      },
      fit() {
        const host = hostRef.current;
        const instance = loaded.current;
        if (instance === null || host === null) return false;
        // The whole diagram, also when the first fit started at `minFitZoom`. Without a size yet,
        // the view fits once it gets one (as after a hidden import).
        const fitted = fitBesidePalette(instance.get<CanvasService>("canvas"), host);
        fitPending.current = fitted ? undefined : "whole";
        return fitted;
      },
      zoomLevel() {
        const instance = loaded.current;
        if (instance === null) return undefined;
        const zoom = instance.get<ModelerCanvas>("canvas").zoom();
        return Number.isFinite(zoom) ? zoom : undefined;
      },
      isLoaded: () => loaded.current !== null,
      elementType(id) {
        const type = loaded.current?.get<ElementRegistryService>("elementRegistry").get(id)?.type;
        return type === undefined ? undefined : (waitingRedraws.current.get(id) ?? type);
      },
      retypeTask(id, type) {
        const instance = loaded.current;
        if (instance === null) return false;
        const waiting = waitingRedraws.current;
        if (!isEditingLabel(instance)) {
          runRedraws(instance, waiting);
          return retype(instance, id, type);
        }
        // bpmn-js cancels an open label edit on every command, and ending it here would cut off
        // what the user types, on this task or another: the redraw waits for its end.
        const element = instance.get<ElementRegistryService>("elementRegistry").get(id);
        if (element?.type === type) {
          if (!waiting.delete(id)) return false;
        } else {
          if (element === undefined || !canRetype(element, type)) return false;
          waiting.set(id, type);
        }
        callbacks.current.onChange?.(changeOf(instance, carriedDirty.current || waiting.size > 0));
        return true;
      },
    }),
    [exporterVersion],
  );

  return (
    <figure
      aria-label={canvasLabel}
      className={join(
        "c4v-bpmn c4v-bpmn-modeler isolate m-0 flex h-full min-h-80 flex-col bg-surface font-sans",
        className,
      )}
    >
      <p id={keyboardHintId} className="sr-only">
        {t("bpmn.keyboardHint")}
      </p>
      <div className="relative min-h-0 flex-1">
        <div
          ref={hostRef}
          aria-hidden={failed ? "true" : undefined}
          className={join("absolute inset-0", failed ? "invisible" : undefined)}
        />
        {failed ? (
          <p
            role="alert"
            className="absolute inset-x-0 top-0 m-4 rounded-lg border border-error-line bg-error-bg p-3 text-sm text-error-text"
          >
            {t("bpmn.error")}
          </p>
        ) : null}
      </div>
      {legend && !failed ? (
        <figcaption className="border-t border-border">{layer.legend}</figcaption>
      ) : null}
      {layer.portals}
    </figure>
  );
}

/**
 * What `onChange` reports: whether the drawing changed, and its flow nodes and lanes now.
 * `pending`: the diagram holds unsaved changes the command stack does not have, carried over by a
 * language switch or waiting for a label edit to end.
 */
function changeOf(instance: BpmnJsInstance, pending: boolean): BpmnModelerChange {
  const registry = instance.get<ElementRegistryService>("elementRegistry");
  return {
    // Every import clears the command stack; undoing every command empties it again, unless a
    // language switch carried changes over (their commands stayed with the old modeler).
    dirty: pending || instance.get<CommandStackService>("commandStack").canUndo(),
    flowNodeIds: sortedIds(registry.filter(isFlowNodeShape)),
    laneIds: sortedIds(
      registry.filter((element) => isLaneShape(element) && is(element, "bpmn:Lane")),
    ),
  };
}

/**
 * Reports `zoom` (`onZoomChange`) unless it is the one reported last (`reported`): panning at the
 * same zoom, or a viewbox without a size yet (not finite), reports nothing.
 */
function reportZoom(
  reported: { current: number | undefined },
  report: ((zoom: number) => void) | undefined,
  zoom: number,
): void {
  if (!Number.isFinite(zoom) || zoom === reported.current) return;
  reported.current = zoom;
  report?.(zoom);
}

/**
 * The selected element the parent hears of: one task, event, gateway, sub-process, pool or lane
 * (an external label stands for its element). Several elements, a flow or nothing: `null`.
 */
function selectedId(elements: readonly ViewerElement[]): string | null {
  const targets = new Set(
    elements.map((element) =>
      element.type === "label" && element.labelTarget !== undefined
        ? (element.labelTarget as ViewerElement)
        : element,
    ),
  );
  if (targets.size !== 1) return null;
  const [target] = targets;
  return target !== undefined && isSelectable(target) ? target.id : null;
}

/**
 * Selects the elements of `ids` the new modeler has (after a language switch) and returns the
 * id the parent heard of last, as `selectedId` reads the selection.
 */
function restoreSelection(instance: BpmnJsInstance, ids: readonly string[]): string | null {
  const registry = instance.get<ElementRegistryService>("elementRegistry");
  const elements = ids.flatMap((id) => registry.get(id) ?? []);
  const service = instance.get<SelectionService>("selection");
  if (elements.length > 0) service.select(elements);
  return selectedId(service.get());
}

/** The id of the plane's root shown now (a collapsed sub-process's `<id>_plane` when drilled in). */
function shownRoot(canvas: CanvasService): string | undefined {
  const root = canvas.getRootElement() as Partial<ViewerElement> | undefined;
  return typeof root?.id === "string" ? root.id : undefined;
}

/**
 * Shows the plane of the root `id` again after an import. False when the diagram no longer has
 * that plane (the main plane stays shown); without an id the main plane counts as it.
 */
function showRoot(
  instance: BpmnJsInstance,
  canvas: CanvasService,
  id: string | undefined,
): boolean {
  if (id === undefined) return true;
  const root = instance.get<ElementRegistryService>("elementRegistry").get(id);
  if (root === undefined || canvas.findRoot(id) !== root) return false;
  if (root !== canvas.getRootElement()) canvas.setRootElement(root);
  return true;
}

/**
 * Whether `retypeTask` redraws the element: a task or call activity of another type, unless a flow
 * from an event-based gateway reaches it (BPMN allows receive tasks and catch events there).
 */
function canRetype(element: ViewerElement, type: string): boolean {
  if (element.type === type) return false;
  if (!is(element, "bpmn:Task") && !is(element, "bpmn:CallActivity")) return false;
  const { incoming } = element as unknown as RetypeableElement;
  return !incoming.some(({ source }) => is(source, "bpmn:EventBasedGateway"));
}

/** Runs `retypeTask`'s command; false when the element is not to be redrawn (`canRetype`). */
function retype(instance: BpmnJsInstance, id: string, type: BpmnTaskType): boolean {
  const element = instance.get<ElementRegistryService>("elementRegistry").get(id);
  if (element === undefined || !canRetype(element, type)) return false;
  instance.get<CommandStackService>("commandStack").execute(RETYPE_ACTIVITY, { element, type });
  return true;
}

/** Runs the redraws that waited for a label edit; whether one of them changed the drawing. */
function runRedraws(instance: BpmnJsInstance, waiting: Map<string, BpmnTaskType>): boolean {
  const due = [...waiting];
  waiting.clear();
  return due.map(([id, type]) => retype(instance, id, type)).includes(true);
}

function isEditingLabel(instance: BpmnJsInstance): boolean {
  return instance.get<DirectEditingService>("directEditing").isActive();
}

/** Applies an open label edit and the redraws that waited for it: both belong to the drawing. */
function endLabelEdit(instance: BpmnJsInstance, waiting: Map<string, BpmnTaskType>): void {
  if (isEditingLabel(instance)) instance.get<DirectEditingService>("directEditing").complete();
  runRedraws(instance, waiting);
}

function isSelectable(element: ViewerElement): boolean {
  return isFlowNodeShape(element) || isLaneShape(element);
}

function registryOf(diagram: BpmnImportedDiagram): ElementRegistryService {
  return diagram.instance.get<ElementRegistryService>("elementRegistry");
}

function sortedIds(elements: readonly ViewerElement[]): string[] {
  return [...new Set(elements.map(({ id }) => id))].sort();
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

function join(...classes: ReadonlyArray<string | undefined>): string {
  return classes.filter((name) => name !== undefined && name !== "").join(" ");
}
