/**
 * The parts of the bpmn-js Modeler's services `BpmnModelerView` uses beyond the viewer's
 * (`viewer-services.ts`), typed structurally like those, so diagram-js stays an indirect
 * dependency. Fetch them with `instance.get<…>(name)`.
 */
import type { ViewerElement } from "./viewer-services";

/** diagram-js `selection`. */
export interface SelectionService {
  get(): readonly ViewerElement[];
  /** Replaces the selection (`null` clears it). */
  select(elements: ViewerElement | ViewerElement[] | null): void;
}

/** diagram-js `commandStack`: one entry per modeling command, cleared by every import. */
export interface CommandStackService {
  canUndo(): boolean;
}

/** `commandStack.changed`: after each command, undo and redo, and when an import clears it. */
export interface CommandStackChangedEvent {
  readonly trigger?: "execute" | "undo" | "redo" | "clear" | null;
}

/** `selection.changed`. */
export interface SelectionChangedEvent {
  readonly newSelection: readonly ViewerElement[];
}

/** diagram-js `contextPad`: the pad of entries beside the selected element. */
export interface ContextPadService {
  /** Whether the pad is open, for `target` when one is given. */
  isOpen(target?: ViewerElement): boolean;
}

/** `contextPad.open`: the pad has opened for `current.target` (an element or a selection). */
export interface ContextPadOpenEvent {
  readonly current: { readonly target: ViewerElement | readonly ViewerElement[] };
}

/**
 * diagram-js `scheduler`: runs a task after the current one (a timeout), in order; a task with the
 * id of a waiting one replaces it. The context pad places itself through it.
 */
export interface SchedulerService {
  schedule(task: () => void, id?: string): Promise<unknown>;
}

/** diagram-js `eventBus` with the event payloads the modeler view reads. */
export interface ModelerEventBus {
  on<E>(event: string, callback: (event: E) => void): void;
  off<E>(event: string, callback: (event: E) => void): void;
}

/** A canvas viewbox (diagram coordinates); only the part `viewbox(box)` takes. */
export interface Viewbox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** diagram-js `canvas`, the modeler's part: scrolling, the viewbox and keyboard focus. */
export interface ModelerCanvas {
  scrollToElement(element: ViewerElement): void;
  /** Focuses the canvas `<svg>`, where diagram-js binds its keyboard shortcuts. */
  focus(): void;
  viewbox(): Viewbox;
  viewbox(box: Viewbox): void;
  /** The zoom now (1 is 100 %). */
  zoom(): number;
}

/** `canvas.viewbox.changed`: after each change of the viewbox (zoom or pan). */
export interface ViewboxChangedEvent {
  readonly viewbox: { readonly scale: number };
}

/** diagram-js `directEditing` (label editing). */
export interface DirectEditingService {
  isActive(): boolean;
  /** Ends the open label edit and applies the text as a command. */
  complete(): void;
}

/** The `bpmn:Definitions` root bpmn-moddle serialises. */
export interface DefinitionsObject {
  exporter?: string;
  exporterVersion?: string;
}
