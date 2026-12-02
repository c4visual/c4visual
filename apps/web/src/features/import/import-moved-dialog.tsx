import type { ImportPreview } from "@c4visual/api-contract";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { refDisplayName, shortCommit } from "../../lib/refs";

/**
 * "<ref> wurde inzwischen geändert" for the import (the editor's "ref moved" dialog, 520px, with
 * its header, neutral note and footer): "Übernehmen" came back 409 `ref_changed` because the ref
 * moved and the rows plan differently on its new head (`ImportChangedDetails`). Rows are re-planned
 * as operations, never merged as text, so there is no file to choose: "Aktualisieren" shows the new
 * preview (nothing is written until "Übernehmen" again), "Abbrechen" keeps the old one with
 * "Erneut prüfen" in place of the send buttons. Not a finding: no severity colours.
 */
export function ImportMovedDialog(props: {
  readonly currentRef: string;
  /** The preview the Expert confirmed. */
  readonly previous: ImportPreview | undefined;
  /** The new preview on the moved head; the dialog shows while it is set. */
  readonly next: ImportPreview | undefined;
  readonly onCancel: () => void;
  readonly onUpdate: (next: ImportPreview) => void;
}) {
  const { t } = useTranslation();
  const { next, previous } = props;
  const ref = refDisplayName(props.currentRef);
  const commit = <span className="font-mono text-xs" />;
  return (
    <Dialog open={next !== undefined} onOpenChange={(open) => !open && props.onCancel()}>
      <DialogContent className="flex max-h-[calc(100vh-108px)] w-[520px] flex-col">
        {next !== undefined && (
          <>
            <div className="border-border border-b px-[18px] py-3.5">
              <DialogTitle>{t("import.dialog.moved.title", { ref })}</DialogTitle>
              <DialogDescription className="mt-1 text-text-2">
                <Trans
                  i18nKey="import.dialog.moved.moved"
                  values={{ ref, commit: shortCommit(next.baseCommit ?? "") }}
                  components={{ commit }}
                />
                {previous !== undefined && previous.baseCommit !== null && (
                  <>
                    {" "}
                    <Trans
                      i18nKey="import.dialog.moved.workedOn"
                      values={{ commit: shortCommit(previous.baseCommit) }}
                      components={{ commit }}
                    />
                  </>
                )}
              </DialogDescription>
            </div>
            <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-[18px] py-4">
              <p className="rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
                {t("import.dialog.moved.note", { count: next.operations })}
              </p>
            </div>
            <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button onClick={props.onCancel}>{t("import.dialog.moved.cancel")}</Button>
              <Button variant="primary" onClick={() => props.onUpdate(next)}>
                {t("import.dialog.moved.update")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
