import { ROUTES, type SupportFileResponse } from "@c4visual/api-contract";
import { useMutation } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { callApi } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { docsUrl } from "../../lib/help";
import { CopyButton } from "../account/dialog-parts";
import { downloadBlob } from "../export/browser-export";
import { Panel } from "../views/ui/panel";
import { AdminNote, AdminPage, useReloadSessionWhenForbidden } from "./admin-page";

const GUIDES = {
  de: "de/operate/running#support-datei",
  en: "operate/running#support-file",
} as const;
const NOT_IN_IT = ["names", "secrets", "architecture", "errors"] as const;

/**
 * `/admin/support-file` (docs/design/README.md, "Administration · Support-Datei"; ADR-0056): an admin puts the file together, reads all of it, and downloads or copies
 * the very text that is shown. Nothing is asked for before the click, since the server log names who made one. Admins only, as the other pages.
 */
export function SupportFilePage() {
  const { t } = useTranslation();
  const { locale } = useLocale();
  // The last one stays while a new one is made, and when that fails.
  const [file, setFile] = useState<SupportFileResponse>();
  const make = useMutation({
    mutationFn: () => callApi(ROUTES.makeSupportFile),
    onSuccess: setFile,
  });
  const forbidden = isForbidden(make.error);
  useReloadSessionWhenForbidden(forbidden);
  const text = useRef<HTMLElement>(null);
  const isThere = file !== undefined;
  // The button that was clicked has gone: whoever uses the keyboard goes on at the text. Who is somewhere else by now stays there.
  useEffect(() => {
    if (isThere && document.activeElement === document.body)
      text.current?.focus({ preventScroll: true });
  }, [isThere]);
  const guide = docsUrl(GUIDES[locale]);
  const again = (
    <Button
      {...(isThere ? {} : { variant: "primary" as const })}
      // Not disabled while it is made: it keeps the focus.
      aria-disabled={make.isPending}
      onClick={() => {
        if (!make.isPending) make.mutate();
      }}
    >
      {t(
        make.isPending
          ? "admin.supportFile.making"
          : isThere
            ? "admin.supportFile.again"
            : "admin.supportFile.make",
      )}
    </Button>
  );
  return (
    <AdminPage
      title={t("admin.supportFile.title")}
      subtitle={t("admin.supportFile.subtitle")}
      forbidden={forbidden}
    >
      <AdminNote
        action={
          <Button asChild>
            <a href={guide} target="_blank" rel="noopener noreferrer">
              {t("admin.supportFile.guide")}
            </a>
          </Button>
        }
      >
        <Trans i18nKey="admin.supportFile.note" components={{ b: <b className="text-text" /> }} />
      </AdminNote>
      <Panel
        title={t("admin.supportFile.content.title")}
        hint={isThere ? t("admin.supportFile.content.hint") : undefined}
        bodyClassName="flex flex-col gap-3.5 p-[18px] text-sm"
      >
        <p role="status" className="sr-only">
          {make.isPending
            ? t("admin.supportFile.making")
            : make.isSuccess
              ? t("admin.supportFile.made")
              : ""}
        </p>
        {make.isError && !forbidden && (
          <p role="alert" className="m-0 text-error-text">
            {t("admin.supportFile.error")}
          </p>
        )}
        {file === undefined ? (
          <>
            <p className="m-0">{t("admin.supportFile.content.empty")}</p>
            <div>{again}</div>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="primary"
                onClick={() =>
                  downloadBlob(file.name, new Blob([file.text], { type: "text/plain" }))
                }
              >
                {t("admin.supportFile.download")}
              </Button>
              <CopyButton text={file.text} name={file.name} isTall />
              {again}
            </div>
            <section
              ref={text}
              // biome-ignore lint/a11y/noNoninteractiveTabindex: what scrolls is reached by the keyboard
              tabIndex={0}
              aria-label={file.name}
              lang="en"
              className="max-h-[70vh] overflow-auto rounded-lg border border-border bg-surface-subtle p-3.5"
            >
              <pre className="m-0 whitespace-pre-wrap break-words font-mono text-xs leading-relaxed">
                {file.text}
              </pre>
            </section>
          </>
        )}
      </Panel>
      <Panel
        title={t("admin.supportFile.notIn.title")}
        bodyClassName="flex flex-col gap-3 p-[18px] text-sm"
      >
        <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
          {NOT_IN_IT.map((one) => (
            <li key={one}>{t(`admin.supportFile.notIn.${one}`)}</li>
          ))}
        </ul>
        <p className="m-0">{t("admin.supportFile.saysToo")}</p>
        <p className="m-0 text-text-2">
          <Trans
            i18nKey="admin.supportFile.restart"
            components={{
              guide: <GuideLink href={guide} />,
            }}
          />
        </p>
      </Panel>
    </AdminPage>
  );
}

function GuideLink(props: { readonly href: string; readonly children?: ReactNode }) {
  return (
    <a href={props.href} target="_blank" rel="noopener noreferrer">
      {props.children}
    </a>
  );
}
