/**
 * bpmn-js renderer options. bpmn-js applies fill and stroke as inline CSS (tiny-svg), so CSS
 * variables work and the diagram follows the light and dark tokens without re-rendering.
 */
export const bpmnRendererOptions = {
  defaultFillColor: "var(--c4v-surface)",
  defaultStrokeColor: "var(--c4v-text-2)",
  defaultLabelColor: "var(--c4v-text)",
} as const;

/**
 * Label font. bpmn-js measures labels with a canvas context, which cannot resolve CSS
 * variables, so this repeats the `--c4v-font-sans` stack literally.
 */
export const bpmnTextRendererOptions = {
  defaultStyle: {
    fontFamily: '"IBM Plex Sans", system-ui, sans-serif',
    fontSize: 12,
    fontWeight: "normal",
    lineHeight: 1.2,
  },
  externalStyle: {
    fontSize: 12,
  },
} as const;

/** Classes of the canvas markers and the overlay type this package adds. */
export const BPMN_MARKER = {
  /** Participants and lanes. */
  lane: "c4v-bpmn-lane",
  /** Tasks and other elements with an overlay: pointer cursor. */
  interactive: "c4v-bpmn-interactive",
  /** No DSL step maps the task. */
  unmapped: "c4v-bpmn-unmapped",
  /** Severity of the element's most severe finding: its card colours. */
  finding: {
    error: "c4v-bpmn-finding-error",
    warning: "c4v-bpmn-finding-warning",
    info: "c4v-bpmn-finding-info",
  },
  /** Differs from the compared diagram (`BpmnViewProps.changes`): the outline in `text`. */
  changed: "c4v-bpmn-changed",
  /** Highlighted from outside (journey pane). */
  highlight: "c4v-bpmn-highlight",
} as const;

export const BPMN_OVERLAY_TYPE = "c4v-bpmn-task";

/**
 * Below this zoom BpmnView hides the system chips and the read and write data lines: their
 * 12px text would render under 6px. Findings, change chips and the "not linked" marker stay, and
 * the focus button's description keeps every badge.
 */
export const BPMN_DETAIL_MIN_ZOOM = 0.5;

/** Padding in screen pixels when BpmnView pans an element into view (focus, highlight). */
export const BPMN_SCROLL_PADDING = 16;
