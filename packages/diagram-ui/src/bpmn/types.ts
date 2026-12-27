import type { Severity } from "@c4visual/model";
import type { ExportAccent, ExportMetadata, ExportTheme, SvgExport } from "@c4visual/views/export";
import type { ReactNode, Ref } from "react";

/** How a process step uses a data object. */
export type BpmnDataAccess = "read" | "write";

/** A system a task runs on, as the audience should read it (display name or DSL path). */
export interface BpmnSystemBadge {
  readonly label: string;
}

/** A data object a task reads or writes. */
export interface BpmnDataBadge {
  readonly label: string;
  readonly access: BpmnDataAccess;
}

/** Severity of a finding on a task: the diagnostic severities `error`, `warning`, `info`. */
export type BpmnFindingSeverity = Severity;

/**
 * A finding about a task, such as a Medienbruch (C4V-PR-003, warning) or a manual transfer
 * (info). Shown as a chip with the severity's icon and the label; the most severe finding of a task
 * gives the task its card colours.
 */
export interface BpmnTaskFinding {
  readonly severity: BpmnFindingSeverity;
  /** Chip text, already translated and resolved for the audience (e.g. "Medienbruch"). */
  readonly label: string;
  /** Diagnostic code (`C4V-PR-003`). Not shown; the chip carries it as `data-code`. */
  readonly code?: string;
}

/**
 * Presentation data of one BPMN task (or other flow node a DSL step points at). Labels are
 * already resolved for the audience; the view adds no business rules.
 */
export interface BpmnTaskInfo {
  readonly systems: readonly BpmnSystemBadge[];
  readonly data: readonly BpmnDataBadge[];
  /**
   * False when no DSL step maps the task (C4V-PR-004). Absent: as without an entry, only a task
   * counts as unmapped (an entry that carries only comments, #425).
   */
  readonly mapped?: boolean;
  /**
   * Findings on the task (diagnostics the page mapped to this BPMN id). Repeats (same severity and
   * label) show once; C4V-PR-004 is not repeated on an unmapped task, the "not linked" marker
   * already stands for it.
   */
  readonly findings?: readonly BpmnTaskFinding[];
  /**
   * Open comments on the step (ADR-0044): a neutral chip with a speech bubble and the count in
   * the top row, and the count in the task's description. App data, not the model: never drawn
   * into an export. Absent or 0: no chip.
   */
  readonly comments?: number;
  /**
   * Documents that tell how the step is done (ADR-0049): a neutral chip with a page in the top row,
   * beside the comments, and the number in the task's description. A help for the reader beside the
   * drawing: never drawn into an export. Absent or 0: no chip.
   */
  readonly documents?: number;
  /**
   * The process that describes this step (`calls`, ADR-0048), named as the audience reads it: a
   * neutral chip with an icon in the top row, whatever the element's BPMN type, and a part of the
   * description. Part of the model, so exports draw it. Absent: no chip.
   */
  readonly linkedProcess?: { readonly label: string };
}

/** Per BPMN element id. Tasks of the diagram without an entry count as unmapped. */
export type BpmnTaskInfoMap = Readonly<Record<string, BpmnTaskInfo>>;

/**
 * How an element of the shown diagram differs from the diagram it is compared with (the proposal
 * review, ProcessReview design): drawn new, renamed, retyped (another BPMN type, e.g. a task made a
 * user task), moved to another lane, or its step's links (system, data, interfaces, role) changed.
 * Removed elements are not in the shown diagram; the page lists them (`BpmnViewProps.details`).
 * The chips show in `BPMN_CHANGE_KINDS` order.
 */
export type BpmnChangeKind = "added" | "renamed" | "retyped" | "moved" | "relinked";

/** Change kinds per BPMN element id. Ids not in the diagram are ignored. */
export type BpmnChangeMap = Readonly<Record<string, readonly BpmnChangeKind[]>>;

/** What `BpmnViewProps.changes` marks: the changed elements and what they are compared with. */
export interface BpmnViewChanges {
  readonly elements: BpmnChangeMap;
  /** The compared diagram's ref as the reader knows it (`main`): legend and descriptions name it. */
  readonly against: string;
}

export interface BpmnImportResult {
  /** bpmn-js import warnings (English parser text, not user-facing). */
  readonly warnings: readonly string[];
}

/**
 * An imported read-only BPMN plane, decorated with its committed visible badges, and its zoom from
 * outside the view (apps/web's presentation bar).
 */
export interface BpmnViewHandle {
  /** Rejects if the imported XML, badge inputs, language or active plane changes while exporting. */
  saveSVG(options: {
    readonly metadata: ExportMetadata;
    readonly theme: ExportTheme;
    readonly accent?: ExportAccent;
  }): Promise<SvgExport>;
  /** One zoom step in, as the zoom-in control. */
  zoomIn(): void;
  /** One zoom step out, as the zoom-out control. */
  zoomOut(): void;
  /** The whole diagram, as the fit control („Alles einpassen“). */
  fit(): void;
}

export interface BpmnViewProps {
  /** Explicit visibility for system names at any zoom. Omit to use the zoom-dependent default. */
  readonly showSystemNames?: boolean;
  /** Null until this exact XML and its badge portals commit; stable for equivalent input values. */
  readonly ref?: Ref<BpmnViewHandle>;
  /** BPMN 2.0 XML with DI. The diagram is imported again only when this string changes. */
  readonly xml: string;
  /** Badges, findings and mapping state per BPMN element id. */
  readonly tasks?: BpmnTaskInfoMap;
  /**
   * Marks changed elements (the proposal review): a neutral chip per change kind at the start of
   * the top badge row ("neu", "umbenannt", "Typ geändert", "verschoben", "neu verknüpft"), the
   * outline in the emphasis colour `text`, the change in the element's description, and a legend
   * entry. Never colour alone. Without it the view looks as before.
   */
  readonly changes?: BpmnViewChanges;
  /**
   * Content between the diagram and the legend, such as the review's list of removed tasks and
   * renamed lanes, which the shown diagram cannot draw.
   */
  readonly details?: ReactNode;
  /**
   * Classes of the diagram area, which by default takes the height the view leaves it. A view that
   * sizes to its content (in a parent without a height) sets the diagram's height here as a flex
   * basis, e.g. `basis-[412px]`.
   */
  readonly diagramClassName?: string;
  /** BPMN element ids to highlight (journey pane sync). Unknown ids are ignored. */
  readonly highlighted?: readonly string[];
  /** Pointer or keyboard focus entered (`id`) or left (`null`) a task. */
  readonly onTaskHover?: (id: string | null) => void;
  /** A task was clicked or activated with the keyboard. */
  readonly onTaskSelect?: (id: string) => void;
  /** The diagram was imported and rendered. */
  readonly onImported?: (result: BpmnImportResult) => void;
  /** The XML could not be imported; the view shows an error message instead. */
  readonly onError?: (error: Error) => void;
  /** Shows accessible zoom-in, zoom-out and whole-diagram fit controls (default `false`). */
  readonly controls?: boolean;
  /**
   * Initial minimum readable scale, capped at 1. Large diagrams start at their first task and
   * can be panned. Explicit Fit always shows the whole diagram, even below this scale.
   * Applied after XML import, never on metadata updates or manual navigation.
   */
  readonly minFitZoom?: number;
  /**
   * Pixels at the top of the diagram area that a whole fit leaves free, for an overlay drawn there
   * (apps/web's presentation bar); default 0. The diagram is fitted into the area below.
   */
  readonly fitTop?: number;
  /**
   * How far a whole fit may zoom in to fill the view (default 1, so small diagrams keep the
   * design's type sizes; "Präsentieren" passes `PRESENT_FIT_MAX_ZOOM`).
   */
  readonly fitMaxZoom?: number;
  /**
   * Fits the diagram again whenever the view changes size, until the user zooms or pans (a
   * presented diagram, whose screen or window changes size). Default `false`: a resize keeps the
   * view. A change of `fitTop`, `fitMaxZoom` or `refitOnResize` (a presentation starts or ends)
   * fits the diagram again either way, and the next resizes too until the user zooms or pans.
   */
  readonly refitOnResize?: boolean;
  /**
   * What a plain wheel over the diagram does: `"page"` (default) scrolls the page around it and
   * never reaches the diagram; `"zoom"` zooms the diagram at the pointer, as Ctrl + wheel does, for
   * a view whose page cannot scroll ("Präsentieren", as ViewCanvas's `wheel="zoom"`).
   */
  readonly wheel?: "page" | "zoom";
  /**
   * When `highlighted` changes (and after an import with a highlight), pans the first highlighted
   * element on the shown plane into view with `scrollToElement`, at the current zoom; an element
   * already in view does not move the diagram. Never drills into a collapsed sub-process. Default
   * `false`.
   */
  readonly scrollToHighlighted?: boolean;
  /** Shows the legend of badges and markers below the diagram (default `true`). */
  readonly legend?: boolean;
  /** Accessible name of the diagram region; defaults to the translated "BPMN diagram". */
  readonly label?: string;
  /** Classes of the outer element; size the view here (it fills its parent by default). */
  readonly className?: string;
}

/** What the modeler reports after each import and command (`BpmnModelerViewProps.onChange`). */
export interface BpmnModelerChange {
  /**
   * The drawing differs from the imported XML: the command stack is not back where the import
   * left it. Undoing every command clears it; only then may a save leave the `.bpmn` as it is
   * (ADR-0025).
   */
  readonly dirty: boolean;
  /** Ids of the flow nodes the diagram has now (tasks, events, gateways, …), sorted. */
  readonly flowNodeIds: readonly string[];
  /** Ids of the lanes the diagram has now, sorted. */
  readonly laneIds: readonly string[];
}

/** The BPMN types `BpmnModelerHandle.retypeTask` changes between: every task and the call activity. */
export type BpmnTaskType =
  | "bpmn:Task"
  | "bpmn:BusinessRuleTask"
  | "bpmn:ManualTask"
  | "bpmn:ReceiveTask"
  | "bpmn:ScriptTask"
  | "bpmn:SendTask"
  | "bpmn:ServiceTask"
  | "bpmn:UserTask"
  | "bpmn:CallActivity";

/** The imperative handle of `BpmnModelerView` (its `ref`). */
export interface BpmnModelerHandle {
  /**
   * The diagram as BPMN 2.0 XML for a save (ADR-0025): `saveXML({ format: true })` with
   * `exporter="C4visual"` and the view's `exporterVersion`, after an open label edit is
   * completed. `keepLabelEdit` leaves an open label edit open instead, its text not yet in the
   * XML: for a live read of the drawing while the user types (the label's command, once the edit
   * ends, reports the change again). Rejects while no diagram is loaded.
   */
  saveXML(options?: { readonly keepLabelEdit?: boolean }): Promise<string>;
  /**
   * Scrolls the element into view at the current zoom, beside the palette and the watermark;
   * an element already whole in view there is not moved. False when the diagram has no
   * element with this id. Works from the first `onChange` on (a deep link scrolls there, also
   * from a start at `minFitZoom`).
   */
  scrollTo(id: string): boolean;
  /**
   * Moves keyboard focus to the canvas `<svg>`, where the Modeler's shortcuts (Delete, E, R,
   * Ctrl+Z, ...) act on the selection; false while no diagram is loaded.
   */
  focusCanvas(): boolean;
  /**
   * Zooms by `step` of diagram-js's zoom steps around the canvas centre, as the canvas's
   * `Ctrl +` / `Ctrl -` do: `1` zooms in, `-1` out (between 20 % and 400 %). False while no
   * diagram is loaded.
   */
  zoom(step: number): boolean;
  /**
   * Fits the whole diagram into the view beside the palette and the watermark (at most at 100 %),
   * as the first import does unless it starts at `minFitZoom`. False while no diagram is loaded or
   * the canvas has no size yet; it fits once the canvas gets one.
   */
  fit(): boolean;
  /** The canvas's zoom now (1 is 100 %); `undefined` while no diagram is loaded. */
  zoomLevel(): number | undefined;
  /**
   * Whether a diagram is loaded: false until the first import is through (bpmn-js itself loads
   * first), again between a language switch and the next modeler's import, and after a failed
   * import. True from the `onChange` that reports the import on.
   */
  isLoaded(): boolean;
  /**
   * The BPMN type the element is drawn as now (`bpmn:UserTask`), or will be once a waiting
   * `retypeTask` has run; `undefined` when the diagram has no element with this id or none is loaded.
   */
  elementType(id: string): string | undefined;
  /**
   * Draws a task as another task type or as a call activity, in place, as one command the user can
   * undo: id, name, size, flows, lane, boundary events, vendor data and the selection stay. While a
   * label edit is open, on any element, the redraw waits until the user ends it (or `saveXML` or
   * a language switch does), so typing goes on; the drawing counts as changed from the call on.
   * `onChange` reports it as any other command, but not one run inside the `onChange` of an
   * import: wait for an effect after it. False, and nothing changes, for an unknown id, any element but a task or call
   * activity (events, gateways and sub-processes are never redrawn), an element that already has
   * this type, and one behind an event-based gateway, whose targets BPMN limits to receive tasks
   * and catch events; also while no diagram is loaded.
   */
  retypeTask(id: string, type: BpmnTaskType): boolean;
}

export interface BpmnModelerViewProps {
  /** BPMN 2.0 XML with DI. The diagram is imported again only when this string changes. */
  readonly xml: string;
  /** Badges, findings and mapping state per BPMN element id (as `BpmnViewProps.tasks`). */
  readonly tasks?: BpmnTaskInfoMap;
  /** BPMN element ids to highlight. Unknown ids are ignored. */
  readonly highlighted?: readonly string[];
  /**
   * The selected element (controlled): a task, event, gateway, sub-process, pool or lane id, or
   * `null` for none. Unknown ids select nothing. Left out (`undefined`), the selection is
   * uncontrolled: the Modeler keeps the user's selection and still reports it through `onSelect`.
   */
  readonly selection?: string | null;
  /**
   * The user selected an element by click or keyboard (`id`) or cleared the selection (`null`;
   * also for several elements or a flow). A controlled view shows `selection` again unless it
   * changes.
   */
  readonly onSelect?: (id: string | null) => void;
  /** After each import and each command (also undo and redo). */
  readonly onChange?: (change: BpmnModelerChange) => void;
  /**
   * The canvas's zoom (1 is 100 %, as `zoomLevel()` reads it) after each import and each time it
   * changes: the handle's `zoom` and `fit`, the mouse wheel, the keyboard, a language switch.
   * Panning at the same zoom reports nothing.
   */
  readonly onZoomChange?: (zoom: number) => void;
  /** The modeler could not be loaded or the XML not imported; the view shows a message. */
  readonly onError?: (error: Error) => void;
  /** Shows the legend of badges and markers below the diagram (default `true`). */
  readonly legend?: boolean;
  /** Accessible name of the diagram region; defaults to the translated "BPMN diagram". */
  readonly label?: string;
  /**
   * `exporterVersion` written by `saveXML`: the running C4visual version (ADR-0025). Required,
   * so no save can leave it out; it replaces an earlier tool's version.
   */
  readonly exporterVersion: string;
  /**
   * Readable minimum scale of the first fit, capped at 1 (as `BpmnViewProps.minFitZoom`):
   * when the whole diagram beside the palette would be smaller, it starts at this scale at its
   * first task, clear of the palette, and the user pans to the rest. Read at the first import (or
   * the first size of a hidden view) only; default none.
   */
  readonly minFitZoom?: number;
  /** Classes of the outer element; size the view here (it fills its parent by default). */
  readonly className?: string;
  /**
   * `saveXML()`, `scrollTo(id)`, `focusCanvas()`, `zoom(step)`, `fit()`, `zoomLevel()`,
   * `isLoaded()`, `elementType(id)` and `retypeTask(id, type)`.
   */
  readonly ref?: Ref<BpmnModelerHandle>;
}
