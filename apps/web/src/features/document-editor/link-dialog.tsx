/** The address of a link in the text, and its words when nothing is selected. */
import { type FormEvent, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../../components/ui/dialog";
import { safeHref } from "../documents/markdown-tree";
import { FieldError, fieldClass, LABEL } from "../edit/fields";

/** What somebody types as an address: `www.…` means a page, a mail address a mail. */
export function linkAddress(text: string): string | undefined {
  const value = text.trim().replaceAll(" ", "%20");
  if (value === "") return undefined;
  if (/^[^\s@/:]+@[^\s@/:]+\.[^\s@/:]+$/.test(value)) return safeHref(`mailto:${value}`);
  return safeHref(/^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`);
}

export function LinkDialog(props: {
  /** The address of the link at the cursor. */
  readonly href: string | undefined;
  /** Whether the link needs words of its own. */
  readonly asksLabel: boolean;
  readonly onDone: (href: string, label: string) => void;
  readonly onRemove: () => void;
  readonly onClose: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const [address, setAddress] = useState(props.href ?? "");
  const [label, setLabel] = useState("");
  const [tried, setTried] = useState(false);
  const href = linkAddress(address);
  const wrong = tried && href === undefined ? t("documents.write.link.invalid") : undefined;
  const send = (event: FormEvent) => {
    event.preventDefault();
    if (href === undefined) setTried(true);
    else props.onDone(href, label.trim());
  };
  return (
    <Dialog open onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent className="flex w-[480px] flex-col">
        <form onSubmit={send} className="contents">
          <div className="border-border border-b px-[18px] py-3.5">
            <DialogTitle>{t("documents.write.link.title")}</DialogTitle>
            <DialogDescription className="mt-1 text-text-2">
              {t("documents.write.link.help")}
            </DialogDescription>
          </div>
          <div className="flex flex-col gap-2 px-[18px] py-4">
            <label htmlFor={`${id}-address`} className={LABEL}>
              {t("documents.write.link.address")}
            </label>
            <input
              id={`${id}-address`}
              type="text"
              inputMode="url"
              maxLength={2000}
              value={address}
              placeholder="https://"
              aria-invalid={wrong !== undefined}
              aria-describedby={wrong === undefined ? undefined : `${id}-error`}
              onChange={(event) => setAddress(event.currentTarget.value)}
              className={fieldClass(wrong, "min-h-10 px-2.5")}
            />
            <FieldError id={`${id}-error`} text={wrong} />
            {props.asksLabel && (
              <>
                <label htmlFor={`${id}-label`} className={LABEL}>
                  {t("documents.write.link.label")}
                </label>
                <input
                  id={`${id}-label`}
                  type="text"
                  maxLength={300}
                  value={label}
                  onChange={(event) => setLabel(event.currentTarget.value)}
                  className={fieldClass(undefined, "min-h-10 px-2.5")}
                />
              </>
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2 border-border border-t px-[18px] py-3">
            {props.href !== undefined && (
              <Button className="mr-auto" onClick={props.onRemove}>
                {t("documents.write.link.remove")}
              </Button>
            )}
            <Button onClick={props.onClose}>{t("documents.write.cancel")}</Button>
            <Button type="submit" variant="primary">
              {t("documents.write.link.apply")}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
