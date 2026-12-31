/**
 * A picture before it goes into the text (#568): how it looks, a short description, and the hint about names and
 * customer data. Only „Einfügen“ sends it to the store, so nothing leaves the computer that nobody looked at. Also the
 * dialog that changes the description of a picture that is there.
 */
import {
  INVALID_PICTURE_REASONS,
  InvalidPictureDetails,
  PictureTooLargeDetails,
  pictureUrl,
  ROUTES,
} from "@c4visual/api-contract";
import { useMutation } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { type FormEvent, useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogAnswer, DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { ApiRequestError, callApi, orUnknown } from "../../lib/api";
import { fieldClass, LABEL } from "../edit/fields";
import type { PictureValue } from "./commands";

/** The longest description: it is read out in one go. */
const DESCRIPTION_MAX = 300;

/** A film or a document that was dropped on the text: not read at all, since it may be of any size. */
const isNoPicture = ({ type }: File) => type !== "" && !type.startsWith("image/");

/** The picture as an address the page may show (its policy allows no `blob:`) and as the store takes it. */
function readFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(file);
  });
}

export function pictureProblem(error: unknown, t: TFunction): string {
  if (!(error instanceof ApiRequestError)) return t("documents.write.picture.errors.failed");
  if (error.code === "invalid_picture") {
    const details = InvalidPictureDetails.safeParse(error.details);
    const reason = details.success ? details.data.reason : INVALID_PICTURE_REASONS[0];
    return t(`documents.write.picture.errors.${reason}`);
  }
  if (error.code === "payload_too_large") {
    const details = PictureTooLargeDetails.safeParse(error.details);
    return details.success
      ? t("documents.write.picture.errors.tooLarge", {
          max: Math.floor(details.data.maxBytes / 1024 / 1024),
        })
      : t("documents.write.picture.errors.dimensions");
  }
  if (error.code === "picture_refused") return t("documents.write.picture.errors.refused");
  if (error.code === "picture_store_full") return t("documents.write.picture.errors.full");
  return t(orUnknown(error, "documents.write.picture.errors.failed"));
}

export function PictureDialog(props: {
  /** A file to put in, or a picture of the text whose description changes. */
  readonly picture: File | PictureValue;
  /** How many more files wait for their description. */
  readonly more: number;
  readonly onDone: (picture: PictureValue) => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const { picture } = props;
  const file = picture instanceof File ? picture : undefined;
  const there = picture instanceof File ? undefined : picture;
  const [alt, setAlt] = useState(there?.alt ?? "");
  const [shown, setShown] = useState<string | null | undefined>(
    there === undefined ? undefined : pictureUrl(there.hash),
  );
  useEffect(() => {
    if (file === undefined || isNoPicture(file)) return;
    let live = true;
    readFile(file).then(
      (address) => live && setShown(address),
      () => live && setShown(null),
    );
    return () => {
      live = false;
    };
  }, [file]);
  const upload = useMutation({
    mutationFn: async (): Promise<PictureValue> => {
      const description = alt.trim();
      if (there !== undefined) return { hash: there.hash, alt: description };
      const data = (shown ?? "").slice((shown ?? "").indexOf(",") + 1);
      const { hash } = await callApi(ROUTES.uploadPicture, { body: { data } });
      return { hash, alt: description };
    },
    onSuccess: props.onDone,
  });
  const problem =
    file !== undefined && isNoPicture(file)
      ? t("documents.write.picture.errors.type")
      : shown === null
        ? t("documents.write.picture.errors.broken")
        : upload.isError
          ? pictureProblem(upload.error, t)
          : undefined;
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (shown && !upload.isPending) upload.mutate();
  };
  return (
    <Dialog open onOpenChange={(open) => !open && !upload.isPending && props.onClose()}>
      <DialogContent className="flex w-[560px] flex-col">
        <form onSubmit={send} className="contents">
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>
              {t(
                there === undefined
                  ? "documents.write.picture.title"
                  : "documents.write.picture.describe",
              )}
            </DialogTitle>
            <DialogDescription className="mt-1 text-text-2">
              {t("documents.write.picture.help")}
            </DialogDescription>
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-[18px] py-4">
            {shown && (
              <div className="flex justify-center rounded-lg bg-surface-subtle p-2">
                <img
                  src={shown}
                  alt=""
                  className="max-h-[min(300px,40dvh)] max-w-full object-contain"
                />
              </div>
            )}
            <label htmlFor={`${id}-alt`} className={LABEL}>
              {t("documents.write.picture.description")}
            </label>
            <input
              id={`${id}-alt`}
              type="text"
              maxLength={DESCRIPTION_MAX}
              value={alt}
              disabled={upload.isPending}
              aria-describedby={`${id}-hint`}
              placeholder={t("documents.write.picture.example")}
              onChange={(event) => setAlt(event.currentTarget.value)}
              className={fieldClass(undefined, "min-h-10 px-2.5")}
            />
            <span id={`${id}-hint`} className="text-text-3 text-xs leading-[18px]">
              {t("documents.write.picture.hint")}
            </span>
            {there === undefined && <DialogNote>{t("documents.write.picture.privacy")}</DialogNote>}
          </div>
          {problem !== undefined && (
            <DialogAnswer>
              <DialogNote role="alert">{problem}</DialogNote>
            </DialogAnswer>
          )}
          <div className="flex flex-wrap items-center justify-end gap-2 border-border border-t px-[18px] py-3">
            {props.more > 0 && (
              <span className="mr-auto text-[13px] text-text-3">
                {t("documents.write.picture.more", { count: props.more })}
              </span>
            )}
            <Button disabled={upload.isPending} onClick={props.onClose}>
              {t("documents.write.cancel")}
            </Button>
            <Button type="submit" variant="primary" disabled={!shown || upload.isPending}>
              {t(
                upload.isPending
                  ? "documents.write.picture.uploading"
                  : there === undefined
                    ? "documents.write.picture.insert"
                    : "documents.write.picture.apply",
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
