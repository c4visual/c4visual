/**
 * How the parts of a document's text look, for the page (`document-markdown.tsx`) and for the editor
 * (`features/document-editor`): somebody who writes sees what the reader will get.
 */
import type { Align } from "@c4visual/markdown";

export const TEXT_LOOK = "break-words space-y-3 text-base leading-7";
export const HEADING_LOOK = "break-after-avoid font-semibold leading-snug pt-3";
export const HEADING_SIZE = [
  "text-2xl",
  "text-xl",
  "text-lg",
  "text-base",
  "text-base",
  "text-base",
] as const;
export const ORDERED_LOOK = "list-decimal pl-7";
export const BULLET_LOOK = "list-disc pl-7";
export const listSpace = (tight: boolean) => (tight ? "space-y-1" : "space-y-3");
/** The box of a task takes the bullet's place. */
export const TASK_LOOK = "-ml-6 list-none";
export const TASK_LINE_LOOK = "flex items-start gap-2.5";
export const TASK_BOX_LOOK = "mt-1.5 size-4 shrink-0";
export const QUOTE_LOOK = "space-y-3 border-border border-l-4 pl-4 text-text-2";
export const CODE_BLOCK_LOOK =
  "overflow-x-auto overflow-y-hidden whitespace-pre-wrap rounded-lg bg-surface-subtle p-3 font-mono text-sm leading-6";
export const CODE_LOOK = "rounded bg-surface-subtle px-1 py-0.5 font-mono text-[0.9em]";
export const LINK_LOOK = "text-accent underline underline-offset-2";
export const TABLE_FRAME_LOOK = "relative overflow-x-auto overflow-y-hidden print:overflow-visible";
export const TABLE_LOOK = "w-full border-collapse text-sm leading-6";
export const CELL_LOOK = "border border-border px-3 py-1.5 align-top";
export const HEAD_CELL_LOOK = `${CELL_LOOK} font-semibold`;
export const PICTURE_LOOK =
  "h-auto max-w-full rounded-md print:max-h-[220mm] print:w-auto print:object-contain";
export const NO_PICTURE_LOOK =
  "my-1 inline-block rounded-md border border-border border-dashed px-3 py-2 text-sm text-text-muted";

const ALIGN: Record<NonNullable<Align>, string> = {
  left: "text-left",
  center: "text-center",
  right: "text-right",
};
export const alignLook = (align: Align | undefined) => ALIGN[align ?? "left"];
