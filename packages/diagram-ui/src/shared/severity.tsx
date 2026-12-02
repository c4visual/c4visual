/**
 * The severity look shared by the canvas badges and legend and the BPMN finding chips and legend
 * (docs/design/README.md, Severity): one icon shape per severity and the chip colours. Canvas and
 * BPMN import both from here, so a finding looks the same in every view.
 */
import type { Severity } from "@c4visual/model";
import type { ReactNode } from "react";

/**
 * Chip colours per severity: line, chip background and text (red only for errors). The chip's
 * size and layout stay with each view (canvas badges are sized by the layout, BPMN rows are
 * 16px).
 */
export const SEVERITY_CHIP: Readonly<Record<Severity, string>> = {
  error: "border-error-line bg-error-bg text-error-text",
  warning: "border-warning-card-border bg-warning-bg text-warning-text",
  info: "border-info-card-border bg-info-bg text-info-text",
};

/** Different shapes per severity (octagon, triangle, circle), so colour is never the only cue. */
const SEVERITY_PATHS: Readonly<Record<Severity, ReactNode>> = {
  error: (
    <>
      <path d="M5.5 1.5h5l4 4v5l-4 4h-5l-4-4v-5z" />
      <path d="m6 6 4 4M10 6l-4 4" />
    </>
  ),
  warning: (
    <>
      <path d="M8 1.8 15 14H1z" />
      <path d="M8 6.5v3M8 11.8v.2" />
    </>
  ),
  info: (
    <>
      <circle cx="8" cy="8" r="6.5" />
      <path d="M8 7.5v4M8 4.8v.2" />
    </>
  ),
};

/**
 * The severity's line icon (16 × 16, 12px): it inherits `currentColor` and is decorative
 * (`aria-hidden`), the meaning is always in the text next to it.
 */
export function SeverityIcon({
  severity,
  className,
}: {
  readonly severity: Severity;
  readonly className?: string;
}): ReactNode {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={className ? `size-3 shrink-0 ${className}` : "size-3 shrink-0"}
      data-severity-icon={severity}
    >
      {SEVERITY_PATHS[severity]}
    </svg>
  );
}
