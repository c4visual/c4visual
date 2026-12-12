/**
 * The parts of the bpmn-js (diagram-js) services `BpmnView` and its overlay layer use, typed
 * structurally so the package does not depend on diagram-js directly. Fetch them with
 * `instance.get<…>(name)`.
 */

/** A bpmn-js `Viewer`, `NavigatedViewer` or `Modeler`, reduced to its service lookup. */
export interface BpmnJsInstance {
  get<T>(name: string): T;
}

/** A diagram element (shape, connection, label or root). */
export interface ViewerElement {
  readonly id: string;
  readonly type: string;
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  readonly waypoints?: readonly unknown[];
  readonly labelTarget?: unknown;
  /**
   * The element it is drawn in; only a root (plane) has none, among them the invisible
   * `<id>_plane` root bpmn-js adds for every collapsed sub-process.
   */
  readonly parent?: unknown;
  /** The bpmn-moddle element (untyped in bpmn-js); test it with `is` from bpmn-js. */
  readonly businessObject?: unknown;
}

export interface ElementRegistryService {
  get(id: string): ViewerElement | undefined;
  filter(predicate: (element: ViewerElement) => boolean): ViewerElement[];
}

export interface CanvasService {
  addMarker(element: string, marker: string): void;
  removeMarker(element: string, marker: string): void;
  zoom(scale: "fit-viewport", center: "auto"): number;
  zoom(scale?: number): number;
  viewbox(): CanvasViewbox;
  viewbox(box: CanvasBounds): unknown;
  getSize(): { width: number; height: number };
  resized(): void;
  /** Pans the actual diagram viewport to an element without changing its zoom. */
  scrollToElement(element: string, padding?: number): void;
  /** Pans the viewport by canvas pixels (the drawing moves right and down), at the same zoom. */
  scroll(delta: { readonly dx: number; readonly dy: number }): unknown;
  /** The root (plane) an element is drawn on; a collapsed sub-process has a plane of its own. */
  findRoot(element: string): unknown;
  /** The root (plane) shown now. */
  getRootElement(): unknown;
  /** Shows another root (plane). */
  setRootElement(root: unknown): unknown;
}

export interface OverlayPosition {
  top?: number;
  left?: number;
  bottom?: number;
  right?: number;
}

/** Overlays of one type, or of one type on one element (by id). */
export interface OverlaysFilter {
  readonly element?: string;
  readonly type: string;
}

export interface OverlaysService {
  add(
    element: string,
    type: string,
    overlay: { position: OverlayPosition; html: HTMLElement },
  ): string;
  get(filter: OverlaysFilter): readonly unknown[];
  remove(filter: OverlaysFilter): void;
}

export interface ElementEvent {
  readonly element: ViewerElement;
}

/** `canvas.viewbox.changed`: after every pan and zoom (diagram-js fires it right away). */
export interface ViewboxChangedEvent {
  readonly viewbox: CanvasViewbox;
}

export interface EventBusService {
  on(event: "canvas.viewbox.changed", callback: (event: ViewboxChangedEvent) => void): void;
  on(event: string, callback: (event: ElementEvent) => void): void;
  off(event: "canvas.viewbox.changed", callback: (event: ViewboxChangedEvent) => void): void;
  off(event: string, callback: (event: ElementEvent) => void): void;
}

/** Public diagram-js canvas geometry, in diagram coordinates except the outer pixel size. */
export interface CanvasBounds {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CanvasViewbox extends CanvasBounds {
  readonly scale: number;
  readonly inner: CanvasBounds;
  readonly outer: { readonly width: number; readonly height: number };
}

/** Navigation already installed by bpmn-js NavigatedViewer. */
export interface ZoomScrollService {
  stepZoom(delta: number): void;
  /** Zooms by a wheel's `delta` around `position` (canvas pixels), as Ctrl + wheel does. */
  zoom(delta: number, position: { readonly x: number; readonly y: number }): void;
}
