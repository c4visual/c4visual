/**
 * Building blocks of the view pages, as in the approved designs (docs/design/README.md): panels
 * with a header row, segmented controls, chips, KPI tiles and the uppercase label style.
 */
import { SEVERITY_CHIP } from "@c4visual/diagram-ui";
import type { Severity } from "@c4visual/model";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "../../../lib/utils";

/**
 * A white panel (radius 12) with a header row: h2, `lead` beside it (chips and small buttons that
 * belong to the title), a 13px hint, actions on the right.
 */
export function Panel({
  title,
  lead,
  hint,
  actions,
  children,
  className,
  bodyClassName,
  ...props
}: Omit<ComponentProps<"section">, "title"> & {
  readonly title?: ReactNode;
  readonly lead?: ReactNode;
  readonly hint?: ReactNode;
  readonly actions?: ReactNode;
  readonly bodyClassName?: string;
}) {
  return (
    <section
      {...props}
      className={cn(
        "min-w-0 overflow-hidden rounded-xl border border-border bg-surface",
        className,
      )}
    >
      {(title !== undefined ||
        lead !== undefined ||
        hint !== undefined ||
        actions !== undefined) && (
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
          {title !== undefined && <h2 className="font-semibold text-base">{title}</h2>}
          {lead}
          {hint !== undefined && <span className="text-[13px] text-text-3">{hint}</span>}
          {actions !== undefined && (
            <div className="ml-auto flex flex-wrap items-center gap-2">{actions}</div>
          )}
        </div>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

/** The one label style: 12px, 600, letter-spacing 0.04em, uppercase, `text-muted`. */
export function Label({
  children,
  className,
}: {
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <span
      className={cn("font-semibold text-text-muted text-xs uppercase tracking-[0.04em]", className)}
    >
      {children}
    </span>
  );
}

export interface SegmentOption<T extends string> {
  readonly value: T;
  readonly label: string;
}

/**
 * Segmented control on the `track`: the active segment is `surface-active` with a shadow. A
 * `value` that no option has leaves every segment unpressed.
 */
export function Segmented<T extends string>(props: {
  readonly label: string;
  readonly options: readonly SegmentOption<T>[];
  readonly value: T | undefined;
  readonly onChange: (value: T) => void;
}) {
  return (
    <fieldset className="m-0 inline-flex min-w-0 flex-wrap gap-0.5 rounded-xl border-0 bg-track p-[3px]">
      <legend className="sr-only">{props.label}</legend>
      {props.options.map((option) => {
        const active = option.value === props.value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => props.onChange(option.value)}
            className={cn(
              "c4v-segment inline-flex min-h-9 cursor-pointer items-center rounded-lg px-3 text-[13px]",
              active
                ? "bg-surface-active font-semibold text-text shadow-[0_1px_2px_var(--c4v-shadow)]"
                : "text-text-2 hover:text-text",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </fieldset>
  );
}

/** Chip tones: an accent chip, neutral state (`track`), a passed check, or a severity. */
export type ChipTone = "accent" | "neutral" | "ok" | Severity;

/**
 * The severity tones take the chip colours of the canvas badges and the BPMN finding chips
 * (`SEVERITY_CHIP` from diagram-ui), so a finding looks the same on every page. Its line
 * colour shows only where a chip adds a `border`; the views' chips have none.
 */
const CHIP_TONES: Readonly<Record<ChipTone, string>> = {
  accent: "bg-accent-tint text-accent",
  neutral: "bg-track text-text-2",
  ok: "bg-ok-bg text-ok-text",
  ...SEVERITY_CHIP,
};

/** A 4px-radius chip with 12px text; `data-tone` names its tone (for tests and styles). */
export function Chip({
  tone = "neutral",
  children,
  className,
}: {
  readonly tone?: ChipTone;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    <span
      className={cn("rounded px-2 py-[3px] text-xs", CHIP_TONES[tone], className)}
      data-tone={tone}
    >
      {children}
    </span>
  );
}

/** Text colour of a severity word (error, warning, info). */
export const SEVERITY_TEXT: Readonly<Record<Severity, string>> = {
  error: "text-error-text",
  warning: "text-warning-text",
  info: "text-info-text",
};

/** A finding card (journey step details, "Zu prüfen" on Mein Bereich): border and fill per severity. */
export const FINDING_CARD: Readonly<Record<Severity, string>> = {
  error: "border-error-line bg-error-bg",
  warning: "border-warning-card-border bg-warning-card",
  info: "border-info-card-border bg-info-card",
};

/**
 * The box of a diagram's details sheet (`DiagramPanel`'s `side`: the element panel, the line's
 * interfaces): its own card beside the diagram's frame, the comparison list's 384px column, as
 * tall as its content and sticky 12px below the window's top while the page scrolls past the
 * frame (#449). A row too narrow for both wraps it below the frame.
 */
export const SIDE_SHEET =
  "box-border w-[384px] max-w-full flex-none self-start sticky top-3 rounded-xl border border-border bg-surface";

/** The box of a KPI tile. */
const KPI_TILE = "rounded-xl border border-border bg-surface p-4";

/** What a KPI tile hands the link that draws it (`Kpi`'s `link`): the tile's box and content. */
export interface KpiTile {
  readonly className: string;
  readonly children: ReactNode;
}

/**
 * A KPI tile: label, big number (coloured by tone for findings), meta line. `metaTitle` is the
 * meta line in full, its tooltip where `meta` names only the first few ("und 9 weitere").
 * With `link` the tile is that link, in the same box with the cards' hover line (the finding
 * cards' `border-control`).
 */
export function Kpi(props: {
  readonly label: string;
  /** A count, or a formatted number (a share: „75 %“). */
  readonly value: number | string;
  readonly meta?: string;
  readonly metaTitle?: string;
  readonly tone?: "warning" | "info";
  readonly link?: (tile: KpiTile) => ReactNode;
}) {
  const content = (
    <>
      <div className="text-[13px] text-text-3">{props.label}</div>
      <div
        className={cn(
          "mt-1 font-semibold text-[30px] leading-[38px]",
          props.tone === undefined ? undefined : SEVERITY_TEXT[props.tone],
        )}
      >
        {props.value}
      </div>
      {props.meta !== undefined && (
        <div className="break-words text-text-muted text-xs" title={props.metaTitle}>
          {props.meta}
        </div>
      )}
    </>
  );
  if (props.link === undefined) return <div className={KPI_TILE}>{content}</div>;
  return props.link({
    className: cn(KPI_TILE, "block text-text no-underline hover:border-border-control"),
    children: content,
  });
}

/**
 * A quiet message inside a panel: loading, empty, failed. An `action` (a secondary button) sits
 * under the text, as "Beispielunternehmen laden" in the empty landscape.
 */
export function PanelMessage({
  children,
  action,
}: {
  readonly children: ReactNode;
  readonly action?: ReactNode;
}) {
  if (action === undefined) return <p className="px-[18px] py-6 text-sm text-text-3">{children}</p>;
  return (
    <div className="flex flex-col items-start gap-3 px-[18px] py-6">
      <p className="text-sm text-text-3">{children}</p>
      {action}
    </div>
  );
}
