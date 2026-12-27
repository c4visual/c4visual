import { SEVERITIES } from "@c4visual/model";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { diagramNodes, isLaneShape } from "./diagram-nodes";
import { type BpmnTaskOverlay, overlayIdsKey, taskOverlays } from "./overlay-model";
import { BpmnLegend, TaskOverlay } from "./task-overlay";
import type { BpmnFindingSeverity, BpmnTaskInfoMap, BpmnViewChanges } from "./types";
import { BPMN_MARKER, BPMN_OVERLAY_TYPE } from "./viewer-options";
import type {
  BpmnJsInstance,
  CanvasService,
  ElementEvent,
  ElementRegistryService,
  EventBusService,
  OverlaysService,
  ViewboxChangedEvent,
} from "./viewer-services";

/**
 * One imported diagram of a bpmn-js instance. The owner passes a new object after every import,
 * so the layer starts over; changes made in the diagram afterwards (Modeler commands) come from
 * the instance's `elements.changed` event.
 */
export interface BpmnImportedDiagram {
  readonly instance: BpmnJsInstance;
}

export interface BpmnOverlayLayerOptions {
  /** Badges, findings and mapping state per BPMN element id (`BpmnViewProps.tasks`). */
  readonly tasks: BpmnTaskInfoMap;
  /** BPMN element ids to highlight (`BpmnViewProps.highlighted`). Unknown ids are ignored. */
  readonly highlighted: readonly string[];
  /**
   * Changed elements and what they are compared with (`BpmnViewProps.changes`): chips, the
   * `changed` marker, descriptions and the legend entry. Absent: none.
   */
  readonly changes?: BpmnViewChanges | undefined;
  /** Pointer or keyboard focus entered (`id`) or left (`null`) a task. */
  readonly onTaskHover?: ((id: string | null) => void) | undefined;
  /** A task was clicked or activated with the keyboard. */
  readonly onTaskSelect?: ((id: string) => void) | undefined;
  /**
   * The modeler: every flow node, pool and lane gets an overlay with a focus button, not only the
   * tasks (and the nodes `tasks` describes), so any of them can be selected with the keyboard.
   * Diagram clicks are left to the instance's own selection (a click on a selected element
   * deselects it, shift-click adds), so `onTaskSelect` reports keyboard activation only. Default
   * `false` (BpmnView).
   */
  readonly selectable?: boolean | undefined;
  /**
   * Below this zoom the overlays leave out the system chips and the read and write data lines,
   * whose text would be too small to read (BpmnView: `BPMN_DETAIL_MIN_ZOOM`); findings,
   * change chips and the "not linked" marker stay. Absent (the modeler): always shown.
   */
  readonly showSystemNames?: boolean | undefined;
  readonly detailMinZoom?: number | undefined;
}

export interface BpmnOverlayLayer {
  /** Slots belong to this import and contain this render's portals after its commit. */
  readonly ready: boolean;
  readonly details: boolean;
  readonly slots: ReadonlyMap<string, HTMLElement>;
  /** The overlays shown, in reading and keyboard order. */
  readonly overlays: readonly BpmnTaskOverlay[];
  /** React portals of the task overlays into the bpmn-js overlay boxes; render them anywhere. */
  readonly portals: ReactNode;
  /** The legend of badges and markers, with a sample chip per severity the diagram shows. */
  readonly legend: ReactNode;
}

const NO_SLOTS: ReadonlyMap<string, HTMLElement> = new Map();

/** Instances that fired `diagram.destroy`: their services are left alone from then on. */
const destroyed = new WeakSet<BpmnJsInstance>();

/**
 * The overlay and marker layer of a bpmn-js diagram, for any instance (`NavigatedViewer`,
 * `Modeler`): one overlay box per task with the badges, finding chips and the focus button
 * (React portals), canvas markers for lanes, interactive tasks, unmapped tasks, finding colours
 * and the highlight, hover and click reports from the diagram, and the legend.
 *
 * `diagram` is `null` until an import succeeded (and after a failed one). The layer recomputes
 * on every `elements.changed` of the instance, so shapes a Modeler adds, resizes, replaces or
 * removes get, keep or lose their overlay and markers without a re-import. `tasks` and
 * `highlighted` update in place.
 */
export function useBpmnOverlayLayer(
  diagram: BpmnImportedDiagram | null,
  {
    tasks,
    highlighted,
    changes,
    onTaskHover,
    onTaskSelect,
    selectable = false,
    detailMinZoom,
    showSystemNames,
  }: BpmnOverlayLayerOptions,
): BpmnOverlayLayer {
  const hovered = useRef<string | null>(null);
  const interactive = useRef<ReadonlySet<string>>(new Set());
  const slotsRef = useRef(new Map<string, HTMLElement>());
  // The latest callbacks, so new function props never resubscribe or resync.
  const callbacks = useRef({ onTaskHover, onTaskSelect });
  useLayoutEffect(() => {
    callbacks.current = { onTaskHover, onTaskSelect };
  });

  const [revision, setRevision] = useState(0);
  const [slots, setSlots] = useState(NO_SLOTS);
  const [slotsDiagram, setSlotsDiagram] = useState<BpmnImportedDiagram | null>(null);
  const [details, setDetails] = useState(true);

  const hover = useCallback((id: string | null) => {
    if (hovered.current === id) return;
    hovered.current = id;
    callbacks.current.onTaskHover?.(id);
  }, []);
  const leave = useCallback(
    (id: string) => {
      if (hovered.current === id) hover(null);
    },
    [hover],
  );
  const select = useCallback((id: string) => callbacks.current.onTaskSelect?.(id), []);

  // Per imported diagram: diagram events report hover and click on tasks, and every change of
  // the diagram recomputes the layer. A new diagram (or none) ends any hover.
  useEffect(() => {
    hover(null);
    if (diagram === null) return;
    const { instance } = diagram;
    const eventBus = instance.get<EventBusService>("eventBus");
    const onHover = ({ element }: ElementEvent) => {
      if (interactive.current.has(element.id)) hover(element.id);
    };
    const onOut = ({ element }: ElementEvent) => leave(element.id);
    const onClick = ({ element }: ElementEvent) => {
      if (interactive.current.has(element.id)) select(element.id);
    };
    const onChanged = () => setRevision((current) => current + 1);
    const onDestroy = () => destroyed.add(instance);
    eventBus.on("element.hover", onHover);
    eventBus.on("element.out", onOut);
    if (!selectable) eventBus.on("element.click", onClick);
    eventBus.on("elements.changed", onChanged);
    eventBus.on("diagram.destroy", onDestroy);
    return () => {
      eventBus.off("element.hover", onHover);
      eventBus.off("element.out", onOut);
      eventBus.off("element.click", onClick);
      eventBus.off("elements.changed", onChanged);
      eventBus.off("diagram.destroy", onDestroy);
      interactive.current = new Set();
      slotsRef.current = new Map();
      setSlots(NO_SLOTS);
      setSlotsDiagram(null);
      if (!destroyed.has(instance)) {
        instance.get<OverlaysService>("overlays").remove({ type: BPMN_OVERLAY_TYPE });
      }
    };
  }, [diagram, hover, leave, select, selectable]);

  // Badge details follow the zoom: diagram-js reports every pan and zoom right away, and the state
  // changes only when the zoom crosses `detailMinZoom`. An unknown scale (no size yet) shows them.
  useEffect(() => {
    if (diagram === null || detailMinZoom === undefined) {
      setDetails(true);
      return;
    }
    const { instance } = diagram;
    const update = (scale: number) => setDetails(!(scale < detailMinZoom));
    update(instance.get<CanvasService>("canvas").viewbox().scale);
    const eventBus = instance.get<EventBusService>("eventBus");
    const onViewbox = ({ viewbox }: ViewboxChangedEvent) => update(viewbox.scale);
    eventBus.on("canvas.viewbox.changed", onViewbox);
    return () => eventBus.off("canvas.viewbox.changed", onViewbox);
  }, [diagram, detailMinZoom]);

  // The flow nodes as the diagram has them now: after the import and after every change.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `revision` counts diagram changes
  const nodes = useMemo(
    () =>
      diagram === null
        ? []
        : diagramNodes(diagram.instance.get<ElementRegistryService>("elementRegistry"), {
            lanes: selectable,
          }),
    [diagram, revision, selectable],
  );
  const changed = changes?.elements;
  const overlays = useMemo(
    () =>
      taskOverlays(nodes, tasks, {
        all: selectable,
        ...(changed === undefined ? {} : { changes: changed }),
      }),
    [nodes, tasks, selectable, changed],
  );
  const overlayIds = overlayIdsKey(overlays);
  const unmappedIds = idsKey(overlays.filter((overlay) => overlay.unmapped).map(({ id }) => id));
  const errorIds = idsKey(severityIds(overlays, "error"));
  const warningIds = idsKey(severityIds(overlays, "warning"));
  const infoIds = idsKey(severityIds(overlays, "info"));
  const changedIds = idsKey(
    overlays.filter((overlay) => overlay.changes.length > 0).map(({ id }) => id),
  );
  // Severities of all shown chips (not only the most severe per task), as a stable key.
  const severitiesKey = idsKey(
    overlays.flatMap((overlay) => overlay.findings.map((finding) => finding.severity)),
  );
  const legendSeverities = useMemo(
    () => SEVERITIES.filter((severity) => splitIds(severitiesKey).includes(severity)),
    [severitiesKey],
  );
  const hasComments = overlays.some((overlay) => overlay.comments > 0);
  const hasDocuments = overlays.some((overlay) => overlay.documents > 0);
  const hasLinkedProcesses = overlays.some((overlay) => overlay.linkedProcess !== undefined);
  const highlightedIds = idsKey(highlighted);
  const highlightedSet = useMemo(() => new Set(splitIds(highlightedIds)), [highlightedIds]);

  // One overlay box (task size, at the task's top-left) per task; React renders into it. Boxes
  // are kept while their task is, so a change elsewhere never remounts an overlay; a box whose
  // shape was removed or replaced (bpmn-js drops its overlays) is added again.
  useEffect(() => {
    if (diagram === null || destroyed.has(diagram.instance)) return;
    const { instance } = diagram;
    const service = instance.get<OverlaysService>("overlays");
    const sizes = new Map(nodes.map((node) => [node.id, node]));
    const previous = slotsRef.current;
    const next = new Map<string, HTMLElement>();
    for (const id of splitIds(overlayIds)) {
      const node = sizes.get(id);
      if (node === undefined) continue;
      const html = previous.get(id) ?? document.createElement("div");
      html.className = "c4v-bpmn-slot";
      html.style.width = `${node.width}px`;
      html.style.height = `${node.height}px`;
      if (service.get({ element: id, type: BPMN_OVERLAY_TYPE }).length === 0) {
        service.add(id, BPMN_OVERLAY_TYPE, { position: { top: 0, left: 0 }, html });
      }
      next.set(id, html);
    }
    // A removed shape took its overlays along. Only ask for shapes that still exist: diagram-js
    // reads a filter with an unknown element as the type alone and would remove every box.
    const registry = instance.get<ElementRegistryService>("elementRegistry");
    for (const id of previous.keys()) {
      if (!next.has(id) && registry.get(id) !== undefined) {
        service.remove({ element: id, type: BPMN_OVERLAY_TYPE });
      }
    }
    // diagram-js appends the container of a shape created after the import (drawn, re-created by
    // undo or the replace menu) at the end; the Tab order follows the overlays' DI order instead.
    orderOverlayContainers([...next.values()]);
    slotsRef.current = next;
    interactive.current = new Set(next.keys());
    setSlots((current) => (sameSlots(current, next) ? current : next));
    setSlotsDiagram(diagram);
  }, [diagram, nodes, overlayIds]);

  // Markers, again after every change: a replaced shape loses its markers.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `nodes` changes with the diagram
  useEffect(() => {
    if (diagram === null) return;
    const { instance } = diagram;
    const registry = instance.get<ElementRegistryService>("elementRegistry");
    const lanes = registry.filter(isLaneShape).map(({ id }) => id);
    const undo = [
      mark(instance, lanes, BPMN_MARKER.lane),
      mark(instance, splitIds(overlayIds), BPMN_MARKER.interactive),
      mark(instance, splitIds(unmappedIds), BPMN_MARKER.unmapped),
      mark(instance, splitIds(errorIds), BPMN_MARKER.finding.error),
      mark(instance, splitIds(warningIds), BPMN_MARKER.finding.warning),
      mark(instance, splitIds(infoIds), BPMN_MARKER.finding.info),
      mark(instance, splitIds(changedIds), BPMN_MARKER.changed),
    ];
    return () => {
      for (const unmark of undo) unmark();
    };
  }, [diagram, nodes, overlayIds, unmappedIds, errorIds, warningIds, infoIds, changedIds]);

  // The highlight in an effect of its own: it changes most often.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `nodes` changes with the diagram
  useEffect(() => {
    if (diagram === null) return;
    return mark(diagram.instance, splitIds(highlightedIds), BPMN_MARKER.highlight);
  }, [diagram, nodes, highlightedIds]);

  const portals = overlays.map((overlay) => {
    const slot = slots.get(overlay.id);
    if (slot === undefined) return null;
    return createPortal(
      <TaskOverlay
        overlay={overlay}
        highlighted={highlightedSet.has(overlay.id)}
        onEnter={hover}
        onLeave={leave}
        onSelect={select}
        kinds={selectable}
        details={details}
        showSystemNames={showSystemNames}
        {...(changes === undefined ? {} : { changesAgainst: changes.against })}
      />,
      slot,
      overlay.id,
    );
  });

  return {
    ready:
      diagram !== null && slotsDiagram === diagram && overlayIds === [...slots.keys()].join("\n"),
    details,
    slots,
    overlays,
    portals,
    legend: (
      <BpmnLegend
        severities={legendSeverities}
        showSystemNames={showSystemNames}
        comments={hasComments}
        documents={hasDocuments}
        linkedProcesses={hasLinkedProcesses}
        {...(changes === undefined ? {} : { changesAgainst: changes.against })}
      />
    ),
  };
}

/**
 * Adds a canvas marker to the ids that exist in the diagram; returns the undo, which leaves a
 * destroyed instance alone.
 */
function mark(instance: BpmnJsInstance, ids: readonly string[], marker: string): () => void {
  if (destroyed.has(instance)) return () => {};
  const registry = instance.get<ElementRegistryService>("elementRegistry");
  const canvas = instance.get<CanvasService>("canvas");
  const marked = ids.filter((id) => registry.get(id) !== undefined);
  for (const id of marked) canvas.addMarker(id, marker);
  return () => {
    if (destroyed.has(instance)) return;
    for (const id of marked) {
      if (registry.get(id) !== undefined) canvas.removeMarker(id, marker);
    }
  };
}

/**
 * Puts the diagram-js overlay containers (`.djs-overlays`, one per element) of these slots in the
 * slots' order, so the focus buttons are tabbed through in that order. Only an order that
 * differs is touched. The container holding the focus never moves (moving it would blur the
 * button); the others are placed around it. Other containers are left where they are.
 */
export function orderOverlayContainers(slots: readonly HTMLElement[]): void {
  const containers = slots.flatMap((slot) => {
    const container = slot.closest<HTMLElement>(".djs-overlays");
    return container === null ? [] : [container];
  });
  const parent = containers[0]?.parentElement;
  if (parent === null || parent === undefined) return;
  const wanted = containers.filter((container) => container.parentElement === parent);
  const members = new Set<Element>(wanted);
  const current = [...parent.children].filter((child) => members.has(child));
  if (current.every((container, index) => container === wanted[index])) return;
  const active = parent.ownerDocument.activeElement;
  const pivot = Math.max(
    0,
    wanted.findIndex((container) => active !== null && container.contains(active)),
  );
  for (let index = pivot + 1; index < wanted.length; index += 1) {
    const before = wanted[index - 1] as HTMLElement;
    const container = wanted[index] as HTMLElement;
    if (before.nextElementSibling !== container) parent.insertBefore(container, before.nextSibling);
  }
  for (let index = pivot - 1; index >= 0; index -= 1) {
    const after = wanted[index + 1] as HTMLElement;
    const container = wanted[index] as HTMLElement;
    if (container.nextElementSibling !== after) parent.insertBefore(container, after);
  }
}

function sameSlots(a: ReadonlyMap<string, HTMLElement>, b: ReadonlyMap<string, HTMLElement>) {
  if (a.size !== b.size) return false;
  for (const [id, html] of a) if (b.get(id) !== html) return false;
  return true;
}

/** Ids of the overlays whose most severe finding has the given severity. */
function severityIds(
  overlays: readonly BpmnTaskOverlay[],
  severity: BpmnFindingSeverity,
): string[] {
  return overlays.filter((overlay) => overlay.severity === severity).map(({ id }) => id);
}

/** Effect dependency for a list of BPMN ids (XML ids never contain whitespace). */
function idsKey(ids: readonly string[]): string {
  return [...new Set(ids)].sort().join("\n");
}

function splitIds(key: string): string[] {
  return key === "" ? [] : key.split("\n");
}
