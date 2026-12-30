/** What the dialogs' bodies are made of: a labelled section and a neutral note. */
import { type ReactNode, useEffect, useId, useRef } from "react";
import { cn } from "../lib/utils";

/**
 * `DialogContent` and its body when the body may be longer than the window: only the body scrolls, and the buttons stay in sight. Never a height of its own for
 * the body, and never without `relative`: what is `sr-only` in it is placed absolutely, would hang on the dialog, and give that a scroll bar of its own
 * beside the one of the body. In a low window (a phone on its side, 200 % zoom) the dialog begins further up, or the body has room for no field.
 */
export const LONG_DIALOG =
  "flex flex-col [@media(max-height:500px)]:top-4 [@media(max-height:500px)]:max-h-[calc(100dvh-32px)]";
export const LONG_DIALOG_BODY = "relative min-h-0 flex-1 overflow-y-auto";

/** For the body of a form. `tries`: how often somebody wanted to go on; each time the first field that stops them gets the focus and comes into sight. */
export function useFirstMissing(tries: number) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (tries > 0) body.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [tries]);
  return body;
}

/** A dialog section with its 12px uppercase label (SCHLÜSSEL, DATEIEN, VORSCHLAG, …). */
export function DialogSection(props: {
  readonly title: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className={cn("flex flex-col gap-2", props.className)}>
      <h3 id={id} className="font-semibold text-text-muted text-xs uppercase tracking-[0.04em]">
        {props.title}
      </h3>
      {props.children}
    </section>
  );
}

/**
 * What a dialog answers to its buttons, between its scrolled body and them. Never at the end of the body: under a long
 * list nobody would see it. A long one scrolls by itself; `shrink-0`, or a long body
 * would press it down to nothing (jsdom does not show it).
 */
export function DialogAnswer(props: { readonly children: ReactNode }) {
  return (
    <div className="max-h-[40vh] shrink-0 overflow-y-auto px-[18px] pt-1 pb-3">
      {props.children}
    </div>
  );
}

/** A neutral inner note (`surface-subtle`): what it says is no finding. */
export function DialogNote(props: {
  readonly role?: "alert" | "status";
  readonly id?: string;
  readonly children: ReactNode;
  readonly className?: string;
}) {
  return (
    // No paragraph: a note can hold a list.
    <div
      role={props.role}
      id={props.id}
      className={cn(
        "rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]",
        props.className,
      )}
    >
      {props.children}
    </div>
  );
}
