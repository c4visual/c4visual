import { MAIL_VARIABLES, type MailState, type MailStatusResponse } from "@c4visual/api-contract";
import type { Locale } from "@c4visual/i18n";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { docsUrl } from "../../lib/help";
import { formatDateTime } from "../account/api-tokens";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { mailStatusQuery, useSendTestMail } from "./mail-query";

// The installed guide in the reader's language, as a literal that scripts/docs.test.mjs checks.
const guide = (locale: Locale) =>
  docsUrl(locale === "de" ? "de/operate/email-notifications" : "operate/email-notifications");
const MONO = "break-all font-mono text-xs";

const STATE_LABELS = {
  off: "admin.mail.state.off",
  idle: "admin.mail.state.idle",
  ok: "admin.mail.state.ok",
  failing: "admin.mail.state.failing",
} as const satisfies Record<MailState, string>;

/**
 * `/admin/mail` (ADR-0036): whether C4visual sends notification mails, the SMTP server and
 * the sender, how many notifications wait, the last success and failure, and "Testmail an mich
 * senden". Built from the parts of Administration · Spiegelung (docs/design/README.md): the
 * neutral note, the status panel's facts, neutral chips. The SMTP URL and the sender come from
 * the server's environment only: the page shows and changes neither the login nor an address.
 * Admins only: others get the "Nur für Administratoren." note and fetch nothing.
 */
export function MailPage() {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const query = useQuery({ ...mailStatusQuery, enabled: admin });
  const test = useSendTestMail();
  const forbidden = isForbidden(query.error) || isForbidden(test.error);
  useReloadSessionWhenForbidden(forbidden);
  const data = query.data;

  const action =
    data?.configured === true ? (
      <Button
        variant="primary"
        disabled={test.isPending || !data.recipientAddress}
        onClick={() => test.mutate()}
      >
        {t("admin.mail.test")}
      </Button>
    ) : undefined;

  return (
    <AdminPage
      title={t("admin.mail.title")}
      subtitle={t("admin.mail.subtitle")}
      action={action}
      forbidden={forbidden}
    >
      <p role="status" className="text-sm text-text-2 empty:hidden">
        {test.isSuccess && test.data.sent ? t("admin.mail.testSent") : ""}
      </p>
      {test.isSuccess && !test.data.sent && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]"
        >
          <p>{t("admin.mail.testFailed")}</p>
          <pre className="m-0 whitespace-pre-wrap break-all font-mono text-text text-xs">
            {test.data.error}
          </pre>
        </div>
      )}
      {test.isError && !isForbidden(test.error) && (
        <p role="alert" className="text-error-text text-sm">
          {t(
            test.error instanceof ApiRequestError && test.error.code === "conflict"
              ? "admin.mail.testOff"
              : isOutcomeUnknown(test.error)
                ? "shell.unknown.page"
                : "admin.mail.testError",
          )}
        </p>
      )}
      {query.isPending ? (
        <Panel title={t("admin.mail.panel")}>
          <PanelMessage>{t("admin.mail.loading")}</PanelMessage>
        </Panel>
      ) : query.isError ? (
        <Panel
          title={t("admin.mail.panel")}
          bodyClassName="flex flex-col items-start gap-3 p-[18px]"
        >
          <p role="alert" className="text-sm">
            {t("admin.mail.loadError")}
          </p>
          <Button onClick={() => void query.refetch()}>{t("admin.mail.retry")}</Button>
        </Panel>
      ) : (
        <MailStatusPanel status={query.data} />
      )}
    </AdminPage>
  );
}

function MailStatusPanel({ status }: { readonly status: MailStatusResponse }) {
  const { t } = useTranslation();
  return (
    <>
      {!status.configured && <OffNote status={status} />}
      {status.configured && !status.recipientAddress && (
        <AdminNote role="note">{t("admin.mail.noAddress")}</AdminNote>
      )}
      <Panel title={t("admin.mail.panel")} bodyClassName="flex flex-col gap-4 p-[18px] text-sm">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label={t("admin.mail.fields.state")}>
            <Chip>{t(STATE_LABELS[status.state])}</Chip>
          </Fact>
          <Fact label={t("admin.mail.fields.host")}>
            <Value value={status.host} mono />
          </Fact>
          <Fact label={t("admin.mail.fields.from")}>
            <Value value={status.from} />
          </Fact>
          <Fact label={t("admin.mail.fields.publicUrl")}>
            <span className={MONO}>{status.publicUrl}</span>
          </Fact>
          <Fact label={t("admin.mail.fields.queued")}>
            {t("admin.mail.queued", { count: status.queued })}
          </Fact>
          <Fact label={t("admin.mail.fields.lastSuccess")}>
            <When value={status.lastSuccessAt} />
          </Fact>
        </dl>
        {status.lastError !== null && <FailureNote error={status.lastError} />}
        <p className="text-text-2">{t("admin.mail.hint")}</p>
      </Panel>
    </>
  );
}

/** "E-Mail ist aus." with the variables still to set, and the guide link. */
function OffNote({ status }: { readonly status: MailStatusResponse }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const urlMissing = status.missing.includes(MAIL_VARIABLES.url);
  const fromMissing = status.missing.includes(MAIL_VARIABLES.from);
  const key =
    urlMissing && fromMissing
      ? "admin.mail.off.both"
      : urlMissing
        ? "admin.mail.off.url"
        : "admin.mail.off.from";
  return (
    <AdminNote
      role="status"
      action={
        <Button asChild>
          <a href={guide(locale)} target="_blank" rel="noopener noreferrer">
            {t("admin.mail.guide")}
          </a>
        </Button>
      }
    >
      <Trans
        i18nKey={key}
        values={MAIL_VARIABLES}
        components={{
          b: <b className="text-text" />,
          code: <code className="font-mono text-xs" />,
        }}
      />
    </AdminNote>
  );
}

/** The failing state: since when, and the SMTP server's sanitised message in Plex Mono. */
function FailureNote(props: { readonly error: NonNullable<MailStatusResponse["lastError"]> }) {
  const { locale } = useLocale();
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
      <p>
        <Trans
          i18nKey="admin.mail.failing"
          values={{ since: formatDateTime(locale, props.error.since) }}
          components={{
            b: <b className="text-text" />,
            time: <time dateTime={props.error.since} />,
          }}
        />
      </p>
      <pre className="m-0 whitespace-pre-wrap break-all font-mono text-text text-xs">
        {props.error.message}
      </pre>
    </div>
  );
}

function Fact(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <dt className="text-text-2">{props.label}</dt>
      <dd className="m-0 min-w-0 max-w-full">{props.children}</dd>
    </div>
  );
}

function Value(props: { readonly value: string | null; readonly mono?: boolean }) {
  const { t } = useTranslation();
  if (props.value === null) return <span className="text-text-3">{t("admin.mail.notSet")}</span>;
  return <span className={props.mono ? MONO : "break-words"}>{props.value}</span>;
}

/** A time of the status in the browser's local time, or "noch keiner seit dem Start". */
function When(props: { readonly value: string | null }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  if (props.value === null) return <span className="text-text-3">{t("admin.mail.never")}</span>;
  return <time dateTime={props.value}>{formatDateTime(locale, props.value)}</time>;
}
