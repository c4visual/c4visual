import { HelpLink, type ReaderReportHelp, ROUTES } from "@c4visual/api-contract";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { callApi, orUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { FieldError, fieldClass, LABEL } from "../edit/fields";
import { reloadOpenReports } from "../reader-reports/reports-data";
import { Panel, PanelMessage } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { AUDIT_QUERY_KEY } from "./queries";

const helpQuery = queryOptions({
  queryKey: ["admin", "reader-report-help"],
  queryFn: ({ signal }) => callApi(ROUTES.readerReportHelp, { signal }),
});

/**
 * Administration · Hinweise (ADR-0052): „Wo gibt es Hilfe?“, a text and a link the dialog „Stimmt nicht oder fehlt?“ shows to
 * everyone. The reports themselves stand at their documents, steps and systems.
 */
export function ReaderReportsPage() {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const help = useQuery({ ...helpQuery, enabled: admin });
  const [refused, setRefused] = useState(false);
  const forbidden = isForbidden(help.error) || refused;
  useReloadSessionWhenForbidden(forbidden);
  return (
    <AdminPage
      title={t("admin.readerReports.title")}
      subtitle={t("admin.readerReports.subtitle")}
      forbidden={forbidden}
    >
      <AdminNote role="note">{t("admin.readerReports.note")}</AdminNote>
      <Panel title={t("admin.readerReports.help")} hint={t("admin.readerReports.helpHint")}>
        {help.data !== undefined ? (
          <HelpForm help={help.data} onForbidden={() => setRefused(true)} />
        ) : help.isError ? (
          <div className="flex flex-col items-start gap-3 p-[18px]">
            <p role="alert" className="text-sm">
              {t("admin.aiSettings.loadError")}
            </p>
            <Button onClick={() => void help.refetch()}>{t("admin.aiSettings.retry")}</Button>
          </div>
        ) : (
          <PanelMessage>{t("admin.aiSettings.loading")}</PanelMessage>
        )}
      </Panel>
    </AdminPage>
  );
}

function HelpForm(props: {
  readonly help: ReaderReportHelp;
  /** The role was dropped meanwhile. */
  readonly onForbidden: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  const [text, setText] = useState(props.help.text ?? "");
  const [link, setLink] = useState(props.help.link ?? "");
  const save = useMutation({
    mutationFn: (body: ReaderReportHelp) => callApi(ROUTES.setReaderReportHelp, { body }),
    onError: (error) => {
      if (isForbidden(error)) props.onForbidden();
    },
    onSuccess: (saved) => {
      client.setQueryData(helpQuery.queryKey, saved);
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
      void reloadOpenReports(client);
    },
  });
  const next = { text: text.trim() || null, link: link.trim() || null };
  const invalid = next.link !== null && !HelpLink.safeParse(next.link).success;
  const changed = next.text !== props.help.text || next.link !== props.help.link;
  const edit = (set: (value: string) => void) => (value: string) => {
    set(value);
    if (!save.isPending) save.reset();
  };
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !invalid && !save.isPending) save.mutate(next);
      }}
    >
      <div className="flex max-w-[640px] flex-col gap-4 px-[18px] py-4">
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-text`} className={LABEL}>
            {t("admin.readerReports.text")}
          </label>
          <input
            id={`${id}-text`}
            value={text}
            maxLength={300}
            placeholder={t("admin.readerReports.textExample")}
            onChange={(event) => edit(setText)(event.target.value)}
            className={fieldClass(undefined, "h-10 px-3")}
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-link`} className={LABEL}>
            {t("admin.readerReports.link")}
          </label>
          <input
            id={`${id}-link`}
            value={link}
            maxLength={500}
            placeholder="https://intranet.example.com/it"
            aria-invalid={invalid}
            aria-describedby={invalid ? `${id}-error` : undefined}
            onChange={(event) => edit(setLink)(event.target.value)}
            className={fieldClass(invalid ? "invalid" : undefined, "h-10 px-3")}
          />
          <FieldError
            id={`${id}-error`}
            text={invalid ? t("admin.readerReports.linkInvalid") : undefined}
          />
        </div>
        {save.isError && (
          <DialogNote role="alert">{t(orUnknown(save.error, "admin.errors.failed"))}</DialogNote>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 border-border border-t px-[18px] py-3">
        {save.isSuccess && !changed && (
          <span role="status" className="text-[13px] text-text-2">
            {t("admin.readerReports.saved")}
          </span>
        )}
        <Button type="submit" variant="primary" disabled={!changed || invalid || save.isPending}>
          {t(save.isPending ? "admin.workInstructions.saving" : "admin.workInstructions.save")}
        </Button>
      </div>
    </form>
  );
}
