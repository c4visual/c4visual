import {
  changedValues,
  HelpLink,
  isSameValue,
  type ReaderReportHelp,
  ROUTES,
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
  ChangedMeanwhile,
  hasComeIn,
  knownSince,
  type LostSave,
  mayHaveComeIn,
  saveSeen,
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
          <HelpForm
            help={help.data}
            loadedAt={help.dataUpdatedAt}
            onForbidden={() => setRefused(true)}
          />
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
  readonly loadedAt: number;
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
  /** The save before, when nobody knows yet whether it came in. */
  const [lost, setLost] = useState<LostSave<ReaderReportHelp> & { readonly at?: number }>();
  /** What was loaded since says that it did. */
  const [isIn, setIsIn] = useState(false);
  if (lost !== undefined && lost.at !== props.loadedAt) {
    const isStored = hasComeIn(lost, props.help);
    setLost(undefined);
    setIsIn(isStored);
    setDraft((was) =>
      was === undefined || (isStored && isSame(was, lost.said))
        ? undefined
        : { ...was, seen: knownSince(was.seen, lost, props.help) },
    );
  }
  const seen = draft?.seen ?? props.help;
  const isPaused = usePause(since);
  const stored = (now: ReaderReportHelp) => {
    // An answer from before the save must not arrive after it.
    void client.cancelQueries({ queryKey: helpQuery.queryKey, exact: true });
    client.setQueryData(helpQuery.queryKey, now);
  };
  const showSince = (before: ReaderReportHelp, now: ReaderReportHelp) => {
    setSince({ before, now });
    // From here on they have seen it: saving again replaces it knowingly.
    setDraft((was) => ({ ...(was ?? { text, link }), seen: now }));
  };
  const save = useMutation({
    mutationFn: (values: LostSave<ReaderReportHelp>) =>
      saveSeen<ReaderReportHelp, ReaderReportHelp>({
        ...{ ...values, lost, valuesOf: (answer) => answer },
        onLost: (next) =>
          setLost({ ...next, at: client.getQueryState(helpQuery.queryKey)?.dataUpdatedAt ?? 0 }),
        onKnown: (known) => {
          setLost(undefined);
          setDraft((was) => was && { ...was, seen: known });
        },
        put: (against) =>
          callApi(ROUTES.setReaderReportHelp, { body: { ...values.said, seen: against } }),
        load: () => callApi(ROUTES.readerReportHelp, {}),
      }),
    onError: (error) => {
      if (isForbidden(error)) props.onForbidden();
      if (mayHaveComeIn(error)) void client.invalidateQueries({ queryKey: helpQuery.queryKey });
      if (!(error instanceof ChangedMeanwhile)) return;
      const now = error.now as ReaderReportHelp;
      stored(now);
      showSince(error.seen as ReaderReportHelp, now);
    },
    onSuccess: (saved, { said }) => {
      stored(saved);
      // Typed back to what it was, so the server kept what somebody else has changed.
      if (!isSame(saved, said)) showSince(said, saved);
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
  // As long as nobody knows what came in, the last word is still to be saved, also when it is the old one.
  const changed = draft !== undefined && (!isSame(next, props.help) || lost !== undefined);
  // Back at what is stored there is nothing left to say, and the note must not come up again under the hand of whoever types on.
  if (since !== undefined && !changed) setSince(undefined);
  const edit = (change: { readonly text: string } | { readonly link: string }) => {
    setDraft({ text, link, seen, ...change });
    setIsIn(false);
    if (!save.isPending) save.reset();
  };
  const said = (value: string | null) => value ?? t("knowledge.page.difference.none");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!changed || invalid || save.isPending || isPaused) return;
        setIsIn(false);
        save.mutate({ said: next, seen });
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
        {save.isError && !isIn && !(save.error instanceof ChangedMeanwhile) && (
          <DialogNote role="alert">
            {t(whySaveFailed(save.error, "admin.errors.failed"))}
          </DialogNote>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-3 border-border border-t px-[18px] py-3">
        {(save.isSuccess || isIn) && !changed && (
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
