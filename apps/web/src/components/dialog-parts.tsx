/** What the dialogs' bodies are made of: a labelled section and a neutral note. */
import { type ReactNode, useId } from "react";
import { cn } from "../lib/utils";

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
