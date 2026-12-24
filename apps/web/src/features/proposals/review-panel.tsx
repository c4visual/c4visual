import { type ReactNode, useId } from "react";

/** A panel as on the Proposal designs: header row (h2 16px, hint, extras), then the body. */
export function ReviewPanel(props: {
  readonly title: string;
  readonly hint?: ReactNode;
  readonly extra?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
        <h2 id={id} className="font-semibold text-base">
          {props.title}
        </h2>
        {props.hint}
        {props.extra}
      </div>
      {props.children}
    </section>
  );
}
