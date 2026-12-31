import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { usePause } from "../../components/changed-note";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";

/** A question before something that cannot be taken back. After a success the card or the state goes, and the dialog with it. */
export function Confirm(props: {
  readonly title: string;
  readonly text: string;
  /** What a person has to see before they decide, below the text. */
  readonly children?: ReactNode;
  /** Without it nothing can be confirmed: what was asked about is not there any more. */
  readonly action?: string;
  /** It failed; anything else than `true` says what did when that is not the deletion of a source. */
  readonly error?: ReactNode;
  /** With `error` the question is about something else than before: the second half of a double click must not confirm that. */
  readonly asksAnew?: boolean;
  readonly busy?: boolean;
  readonly onConfirm?: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const hasError = props.error != null && props.error !== false;
  const isPaused = usePause(hasError && props.asksAnew === true);
  return (
    <Dialog open onOpenChange={(open) => !open && !props.busy && props.onClose()}>
      <DialogContent className="w-[480px]">
        <div className="flex flex-col gap-3 px-[18px] py-4">
          <DialogTitle>{props.title}</DialogTitle>
          <DialogDescription>{props.text}</DialogDescription>
          {props.children}
          {hasError && (
            <DialogNote role="alert">
              {props.error === true ? t("knowledge.error.delete") : props.error}
            </DialogNote>
          )}
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose} disabled={props.busy}>
            {t(props.action === undefined ? "knowledge.close" : "knowledge.cancel")}
          </Button>
          {props.action !== undefined && (
            <Button variant="primary" onClick={props.onConfirm} disabled={props.busy || isPaused}>
              {props.action}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
