/**
 * The one leave and discard dialog: the process editor's "Änderungen verwerfen?", the
 * Editor's "Editor verlassen?" and the forms' "Änderungen verwerfen?" (`DiscardDialog` of
 * `features/edit/one-form.tsx`). The ProcessReview design's look: 520px, the title and the
 * description over a bottom border, the footer's 1px top border, the leave choice and the
 * primary keep choice. Its callers pass only their texts and their two choices, so a look change
 * happens here.
 */
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./ui/dialog";

export interface LeaveDialogProps {
  readonly open: boolean;
  readonly title: string;
  readonly description: ReactNode;
  /** The choice that goes ("Verwerfen", "Verlassen"). */
  readonly leaveLabel: string;
  /** The primary choice that stays ("Weiter bearbeiten"). */
  readonly keepLabel: string;
  readonly onLeave: () => void;
  /** Also on Escape and a click outside: the dialog closes without leaving. */
  readonly onKeep: () => void;
  /** The focus starts on the keep choice (the dialog interrupts typing). */
  readonly keepFirst?: boolean;
  /** Once closed: where the focus goes instead of back to where it was, if anywhere. */
  readonly closeFocus?: () => (() => void) | undefined;
}

export function LeaveDialog(props: LeaveDialogProps) {
  const keep = useRef<HTMLButtonElement>(null);
  // The focus before the dialog opened (the dialog has no Radix trigger to return to).
  const returnTo = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (props.open && document.activeElement instanceof HTMLElement) {
      returnTo.current = document.activeElement;
    }
  }, [props.open]);
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onKeep()}>
      <DialogContent
        className="w-[520px]"
        onOpenAutoFocus={(event) => {
          if (props.keepFirst !== true) return;
          event.preventDefault();
          keep.current?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const target = props.closeFocus?.();
          if (target !== undefined) target();
          // Back to where it was, unless what the choice opened took the focus (or the page left).
          else if (
            returnTo.current?.isConnected === true &&
            (document.activeElement === null || document.activeElement === document.body)
          ) {
            returnTo.current.focus();
          }
          returnTo.current = null;
        }}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription className="mt-1 text-text-2 leading-5">
            {props.description}
          </DialogDescription>
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onLeave}>{props.leaveLabel}</Button>
          <Button ref={keep} variant="primary" onClick={props.onKeep}>
            {props.keepLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
