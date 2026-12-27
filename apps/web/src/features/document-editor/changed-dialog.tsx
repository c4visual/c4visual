/**
 * Somebody else changed the text while it was being written (#568): both whole texts beside each other, and a person
 * decides which one stays. Nothing is merged (ADR-0049 §5).
 */
import type { DocumentPicture } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { TextSides } from "../documents/compare-dialog";

export function ChangedDialog(props: {
  readonly mine: { readonly text: string; readonly pictures: readonly DocumentPicture[] };
  readonly theirs: { readonly text: string; readonly pictures: readonly DocumentPicture[] };
  readonly onMine: () => void;
  readonly onTheirs: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex w-[1400px] max-w-[calc(100vw-32px)] flex-col">
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("documents.write.changed.title")}</DialogTitle>
          <DialogDescription>{t("documents.write.changed.help")}</DialogDescription>
        </div>
        {/* biome-ignore lint/a11y/useSemanticElements: it scrolls, and by keyboard only when it can have the focus */}
        <div
          role="group"
          aria-label={t("documents.write.changed.title")}
          // biome-ignore lint/a11y/noNoninteractiveTabindex: see above
          tabIndex={0}
          className="min-h-0 flex-1 overflow-y-auto p-[18px]"
        >
          <TextSides
            left={{ ...props.theirs, title: t("documents.write.changed.theirs") }}
            right={{ ...props.mine, title: t("documents.write.changed.mine") }}
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose}>{t("documents.write.changed.later")}</Button>
          <Button onClick={props.onTheirs}>{t("documents.write.changed.takeTheirs")}</Button>
          <Button variant="primary" onClick={props.onMine}>
            {t("documents.write.changed.keepMine")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
