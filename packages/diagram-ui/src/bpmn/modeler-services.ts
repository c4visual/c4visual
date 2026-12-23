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
  /** Adds a command; the injector creates its handler with the services in `$inject`. */
  registerHandler(command: string, handler: CommandHandlerClass): void;
  execute(command: string, context: object): void;
}

/** A diagram-js command handler: both methods return the changed elements. */
export interface CommandHandlerClass {
  readonly $inject: readonly string[];
  // biome-ignore lint/suspicious/noExplicitAny: each handler names its own services and context
  new (...services: any[]): { execute(context: any): unknown; revert(context: any): unknown };
}

/** A property of a moddle type; `name` is the key its value has on an element. */
interface ModdleProperty {
  readonly name: string;
  /** The value names another element instead of containing it. */
  readonly isReference?: boolean;
}

/** A bpmn-moddle element with the parts a retype reads and writes. */
export interface ModdleElement {
  readonly id: string;
  /** Attributes the BPMN schema does not know (a vendor's). */
  readonly $attrs: Record<string, unknown>;
  readonly $descriptor: {
    readonly properties: readonly ModdleProperty[];
    readonly propertiesByName: Readonly<Record<string, ModdleProperty | undefined>>;
  };
  $parent?: ModdleElement;
  get(name: string): unknown;
  set(name: string, value: unknown): void;
}

/** A shape as the retype command changes it: its bpmn-moddle element, type and marker state. */
export interface RetypeableElement {
  businessObject: ModdleElement;
  type: string;
  collapsed?: boolean | undefined;
  readonly di: ModdleElement;
  readonly incoming: readonly {
    readonly businessObject: ModdleElement;
    readonly source: ViewerElement;
  }[];
  readonly outgoing: readonly { readonly businessObject: ModdleElement }[];
  /** The boundary events on it. */
  readonly attachers?: readonly { readonly businessObject: ModdleElement }[];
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
