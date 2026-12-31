import {
  changedValues,
  HelpLink,
  isSameValue,
  type ReaderReportHelp,
  ROUTES,
  type SetReaderReportHelpRequest,
} from "@c4visual/api-contract";
import { queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChangedNote, Changes, usePause } from "../../components/changed-note";
import { DialogNote } from "../../components/dialog-parts";
import { Button } from "../../components/ui/button";
import { callApi } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import {
  againstSeen,
  ChangedMeanwhile,
  mayHaveComeIn,
  whySaveFailed,
} from "../../lib/changed-meanwhile";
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

const isSame = (a: ReaderReportHelp, b: ReaderReportHelp) =>
  isSameValue(a.text, b.text) && isSameValue(a.link, b.link);

function HelpForm(props: {
  readonly help: ReaderReportHelp;
  /** The role was dropped meanwhile. */
  readonly onForbidden: () => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  const client = useQueryClient();
  /** What was typed, with what was seen when it began; without it the form shows what is stored, also after a reload (#1047). */
  const [draft, setDraft] = useState<{
    readonly text: string;
    readonly link: string;
    readonly seen: ReaderReportHelp;
  }>();
  /** What another admin has changed since, after a save that was refused for it. */
  const [since, setSince] = useState<{
    readonly before: ReaderReportHelp;
    readonly now: ReaderReportHelp;
  }>();
  const { text, link } = draft ?? { text: props.help.text ?? "", link: props.help.link ?? "" };
  /** Sent with a save that may have come in although it failed here: stored just so it is this admin's own, and seen. */
  const [sent, setSent] = useState<ReaderReportHelp>();
  const hasComeIn = sent !== undefined && isSame(props.help, sent);
  const seen = draft === undefined || hasComeIn ? props.help : draft.seen;
  const isPaused = usePause(since);
  const stored = (now: ReaderReportHelp) => client.setQueryData(helpQuery.queryKey, now);
  const showSince = (now: ReaderReportHelp) => {
    setSince({ before: seen, now });
    // From here on they have seen it: saving again replaces it knowingly.
    setDraft((was) => ({ ...(was ?? { text, link }), seen: now }));
  };
  const save = useMutation({
    mutationFn: (body: SetReaderReportHelpRequest) => {
      const put = (seen: ReaderReportHelp | undefined) => () =>
        callApi(ROUTES.setReaderReportHelp, { body: { ...body, seen } });
      return againstSeen(
        put(body.seen),
        () => callApi(ROUTES.readerReportHelp, {}),
        (now) => (sent !== undefined && isSame(now, sent) ? put(now) : undefined),
      );
    },
    onError: (error, { seen: _, ...said }) => {
      if (isForbidden(error)) props.onForbidden();
      if (mayHaveComeIn(error)) {
        setSent(said);
        void client.invalidateQueries({ queryKey: helpQuery.queryKey });
      }
      if (!(error instanceof ChangedMeanwhile)) return;
      const now = error.now as ReaderReportHelp;
      stored(now);
      showSince(now);
    },
    onSuccess: (saved, { seen: _, ...said }) => {
      stored(saved);
      setSent(undefined);
      // Typed back to what it was, so the server kept what somebody else has changed.
      if (!isSame(saved, said)) showSince(saved);
      else {
        setSince(undefined);
        // What was typed while it was being saved is still to be saved.
        setDraft((was) => (was && !isSame(was, said) ? { ...was, seen: saved } : undefined));
      }
      void client.invalidateQueries({ queryKey: AUDIT_QUERY_KEY });
      void reloadOpenReports(client);
    },
  });
  const next = { text: text.trim() || null, link: link.trim() || null };
  const invalid = next.link !== null && !HelpLink.safeParse(next.link).success;
  const changed = draft !== undefined && !isSame(next, props.help);
  // Back at what is stored there is nothing left to say, and the note must not come up again under the hand of whoever types on.
  if (since !== undefined && !changed) setSince(undefined);
  const edit = (change: { readonly text: string } | { readonly link: string }) => {
    setDraft({ text, link, seen, ...change });
    if (!save.isPending) save.reset();
  };
  const said = (value: string | null) => value ?? t("knowledge.page.difference.none");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (changed && !invalid && !save.isPending && !isPaused) save.mutate({ ...next, seen });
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
            onChange={(event) => edit({ text: event.target.value })}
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
            onChange={(event) => edit({ link: event.target.value })}
            className={fieldClass(invalid ? "invalid" : undefined, "h-10 px-3")}
          />
          <FieldError
            id={`${id}-error`}
            text={invalid ? t("admin.readerReports.linkInvalid") : undefined}
          />
        </div>
        {since !== undefined && (
          <ChangedNote isInPage title={t("admin.aiSettings.since.title")} refusal={since}>
            <Changes
              all={changedValues(since.before, since.now).map((name) => ({
                what: t(`admin.readerReports.${name}`),
                ...{ before: said(since.before[name]), now: said(since.now[name]) },
              }))}
            >
              {t("knowledge.since.saveAgain")}
            </Changes>
          </ChangedNote>
        )}
        {save.isError && !hasComeIn && !(save.error instanceof ChangedMeanwhile) && (
          <DialogNote role="alert">
            {t(whySaveFailed(save.error, "admin.errors.failed"))}
          </DialogNote>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 border-border border-t px-[18px] py-3">
        {(save.isSuccess || hasComeIn) && !changed && (
          <span role="status" className="text-[13px] text-text-2">
            {t("admin.readerReports.saved")}
          </span>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={!changed || invalid || save.isPending || isPaused}
        >
          {t(save.isPending ? "admin.workInstructions.saving" : "admin.workInstructions.save")}
        </Button>
      </div>
    </form>
  );
}
