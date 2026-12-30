/**
 * The field look of the guided forms (docs/design/README.md "Editing in Mein Bereich"): 13px/500
 * labels, 40px controls with the `border-input` border, and for a refused field the 1px
 * `error-line` border and the 12px `error-text` line under it.
 */
import { cn } from "../../lib/utils";

/** A field label. */
export const LABEL = "font-medium text-[13px] leading-[19px]";

/** A control's classes, with the error border when `error` is set; `extra` sizes it. */
export function fieldClass(error: string | undefined, extra: string): string {
  return cn(
    "w-full rounded-lg border bg-surface text-sm text-text disabled:opacity-50",
    error === undefined ? "border-border-input" : "border-error-line",
    extra,
  );
}

/** The 12px line under a refused field. */
export function FieldError(props: { readonly id: string; readonly text: string | undefined }) {
  if (props.text === undefined) return null;
  return (
    <span id={props.id} className="text-error-text text-xs leading-[18px]">
      {props.text}
    </span>
  );
}

/**
 * A native radio's label drawn as the design's choice button (the form segments, "Wie kommen die
 * Daten hinüber?"): 40px, the 1.5px `accent` border and `accent-tint` fill when checked. The radio
 * itself is `sr-only`, so arrow keys move between the choices; it is placed absolutely, so its label is `relative`, or it stretches whatever scrolls around it.
 */
export function choiceClass(checked: boolean): string {
  return cn(
    "relative inline-flex min-h-10 cursor-pointer items-center rounded-lg px-3 text-[13px]",
    "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent-line has-[:focus-visible]:outline-offset-2",
    checked
      ? "border-[1.5px] border-accent bg-accent-tint font-semibold text-accent"
      : "border border-border-control bg-surface text-text hover:bg-surface-subtle",
  );
}
