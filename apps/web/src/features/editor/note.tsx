import type { ReactNode } from "react";

/** A neutral note under the page header (Editor designs): `surface-subtle`, a bold lead-in. */
export function Note(props: { readonly children: ReactNode; readonly action?: ReactNode }) {
  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
    >
      <span className="flex-[1_1_360px]">{props.children}</span>
      {props.action}
    </div>
  );
}
