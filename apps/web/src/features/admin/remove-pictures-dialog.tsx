import type { AdminPicture, RemovePicturesResponse } from "@c4visual/api-contract";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { useLocale } from "../../i18n/use-locale";
import { orUnknown } from "../../lib/api";
import { type PicturesSearch, pictureSize, textsOf, useRemovePictures } from "./pictures";

/** One picture for good, or the unused ones of the page. */
export type RemovePicturesTarget =
  | { readonly mode: "for-good"; readonly pictures: readonly [AdminPicture] }
  | { readonly mode: "unused"; readonly pictures: readonly AdminPicture[] };

/**
 * „Bild endgültig löschen?“ and „Ungenutzte Bilder löschen?“ (520px): what goes, which documents name it,
 * and what an admin cannot see from here: older versions, and copies in backups. Neither can be
 * undone, so both ask. For one that was tidied up earlier it asks „Hochladen dieses Bildes sperren?“. A failure stays in the open dialog as a note.
 */
export function RemovePicturesDialog(props: {
  readonly target: RemovePicturesTarget | undefined;
  readonly purpose: PicturesSearch["purpose"];
  readonly onClose: () => void;
  readonly onRemoved: (target: RemovePicturesTarget, answer: RemovePicturesResponse) => void;
  /** Where the focus goes when the row that opened the dialog is gone. */
  readonly onFocusLost: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const opener = useRef<Element | null>(null);
  const remove = useRemovePictures();
  const { target, purpose } = props;
  const own = textsOf(purpose);
  const close = () => {
    // The request is on its way: the dialog stays until it can say what came of it.
    if (remove.isPending) return;
    remove.reset();
    props.onClose();
  };
  const confirm = (chosen: RemovePicturesTarget) =>
    remove.mutate(
      {
        mode: chosen.mode,
        hashes: chosen.pictures.map(({ hash }) => hash),
        ...(purpose === undefined ? {} : { purpose }),
      },
      {
        onSuccess: (answer) => {
          remove.reset();
          props.onRemoved(chosen, answer);
        },
      },
    );
  const forGood = target?.mode === "for-good" ? target.pictures[0] : undefined;
  // Its content is gone already (tidied up): what is asked is that nobody uploads it again.
  const texts = forGood?.removed ? "refuseUpload" : "forGood";

  return (
    <Dialog open={target !== undefined} onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="w-[520px]"
        onOpenAutoFocus={() => {
          opener.current = document.activeElement;
        }}
        onCloseAutoFocus={(event) => {
          if (opener.current?.isConnected === true) return;
          event.preventDefault();
          props.onFocusLost();
        }}
      >
        {target !== undefined && (
          <>
            <div className="flex flex-col gap-2 border-border border-b px-[18px] py-3.5">
              <DialogTitle>
                {forGood !== undefined
                  ? t(`admin.pictures.${texts}.title`)
                  : t("admin.pictures.tidy.title", { count: target.pictures.length })}
              </DialogTitle>
              <DialogDescription>
                {forGood !== undefined
                  ? t(`${own}.${texts}.description`)
                  : t(`${own}.tidy.description`, {
                      size: pictureSize(
                        locale,
                        target.pictures.reduce((sum, { bytes }) => sum + bytes, 0),
                      ),
                    })}
              </DialogDescription>
              {forGood !== undefined && forGood.useCount > 0 && (
                <div className="text-sm">
                  <p>{t(`${own}.forGood.uses`, { count: forGood.useCount })}</p>
                  <ul
                    className={`m-0 mt-1 list-none p-0 text-text-2 text-xs ${purpose === undefined ? "font-mono" : ""}`}
                  >
                    {forGood.uses.map((path) => (
                      <li key={path} className="break-all">
                        {path}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {texts === "forGood" && (
                <p className="text-sm text-text-3">{t("admin.pictures.backups")}</p>
              )}
            </div>
            {remove.isError && (
              <div className="px-[18px] pt-4">
                <DialogNote role="alert">
                  {t(orUnknown(remove.error, "admin.errors.failed"))}
                </DialogNote>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
              <Button disabled={remove.isPending} onClick={close}>
                {t("admin.pictures.cancel")}
              </Button>
              <Button variant="primary" disabled={remove.isPending} onClick={() => confirm(target)}>
                {forGood !== undefined
                  ? t(`admin.pictures.${texts}.confirm`)
                  : t("admin.pictures.tidy.confirm")}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
