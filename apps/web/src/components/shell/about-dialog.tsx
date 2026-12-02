import type { BuildInfo } from "@c4visual/api-contract";
import { useTranslation } from "react-i18next";
import { useLocale } from "../../i18n/use-locale";
import { docsUrl } from "../../lib/help";
import { Button } from "../ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "../ui/dialog";

/**
 * The account menu's About dialog: existing 520px dialog parts, read-only build data
 * (docs/design/README.md, "Build identity").
 */
export function AboutDialog(props: {
  readonly open: boolean;
  readonly build: BuildInfo | undefined;
  readonly onClose: () => void;
  readonly onReturnFocus: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  return (
    <Dialog open={props.open} onOpenChange={(open) => !open && props.onClose()}>
      <DialogContent
        className="w-[520px]"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          props.onReturnFocus();
        }}
      >
        <div className="border-border border-b px-[18px] py-3.5">
          <DialogTitle>{t("shell.about.title")}</DialogTitle>
          <DialogDescription className="mt-1">{t("shell.about.description")}</DialogDescription>
        </div>
        <div className="space-y-4 px-[18px] py-4 text-[13px]">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <dt className="text-text-3">{t("shell.about.version")}</dt>
            <dd className="m-0 break-all font-mono">
              {props.build?.version ?? t("shell.about.unavailable")}
            </dd>
            <dt className="text-text-3">{t("shell.about.commit")}</dt>
            <dd className="m-0 break-all font-mono">
              {props.build?.commit ?? t("shell.about.unavailable")}
            </dd>
            <dt className="text-text-3">{t("shell.about.license")}</dt>
            <dd className="m-0">
              <a
                href="/LICENSE.txt"
                target="_blank"
                rel="noreferrer"
                className="text-accent underline"
              >
                MIT
              </a>
            </dd>
          </dl>
          <p className="m-0 flex flex-wrap gap-x-4 gap-y-2">
            <a
              href="/THIRD-PARTY-NOTICES.txt"
              target="_blank"
              rel="noreferrer"
              className="text-accent underline"
            >
              {t("shell.about.notices")}
            </a>
            <a
              href={docsUrl(locale === "de" ? "de/" : "")}
              hrefLang={locale}
              target="_blank"
              rel="noopener noreferrer"
              className="text-accent underline"
            >
              {t("shell.about.docs")}
            </a>
          </p>
        </div>
        <div className="flex justify-end border-border border-t px-[18px] py-3">
          <Button onClick={props.onClose}>{t("shell.about.close")}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
