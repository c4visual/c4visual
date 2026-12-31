import {
  MIRROR_VARIABLES,
  type MirrorState,
  type MirrorStatusResponse,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, isOutcomeUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { docsUrl } from "../../lib/help";
import { shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../account/api-tokens";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import { mirrorStatusQuery, useSyncMirror } from "./mirror-query";

const GUIDE = docsUrl("operate/git-and-mirror#push-mirror");
const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-top";
const MONO = "break-all font-mono text-xs";

const STATE_LABELS = {
  off: "admin.mirror.state.off",
  running: "admin.mirror.state.running",
  ok: "admin.mirror.state.ok",
  failing: "admin.mirror.state.failing",
} as const satisfies Record<MirrorState, string>;

/** The repository is empty: nothing was pushed yet, so whether the target can be reached is not known (#1076). */
const hasNothingYet = ({ state, lastSuccessAt }: MirrorStatusResponse) =>
  state === "ok" && lastSuccessAt === null;

/**
 * `/admin/mirror` (docs/design/README.md, "Administration · Spiegelung"; ADR-0031): whether
 * the repository is mirrored to the company's git host, the target, the state, the last attempt,
 * success and error, the mirrored refs, and "Jetzt spiegeln". The URL and the token come from the
 * server's environment only: the page shows and changes neither, only whether they are set.
 * Admins only: others get the "Nur für Administratoren." note and fetch nothing.
 */
export function MirrorPage() {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const query = useQuery({ ...mirrorStatusQuery, enabled: admin });
  const sync = useSyncMirror();
  const [started, setStarted] = useState(false);
  const forbidden = isForbidden(query.error) || isForbidden(sync.error);
  useReloadSessionWhenForbidden(forbidden);
  const data = query.data;

  async function syncNow() {
    setStarted(false);
    try {
      await sync.mutateAsync();
      setStarted(true);
    } catch (error) {
      // `conflict`: the mirror went off meanwhile (a restart without the variables).
      if (error instanceof ApiRequestError && error.code === "conflict") void query.refetch();
    }
  }

  const action =
    data?.configured === true ? (
      <Button
        variant="primary"
        disabled={sync.isPending || data.state === "running"}
        onClick={() => void syncNow()}
      >
        {t("admin.mirror.syncNow")}
      </Button>
    ) : undefined;

  return (
    <AdminPage
      title={t("admin.mirror.title")}
      subtitle={t("admin.mirror.subtitle")}
      action={action}
      forbidden={forbidden}
    >
      <p role="status" className="text-sm text-text-2 empty:hidden">
        {started && data?.state === "running" ? t("admin.mirror.started") : ""}
      </p>
      {sync.isError && !isForbidden(sync.error) && (
        <p role="alert" className="text-error-text text-sm">
          {t(
            sync.error instanceof ApiRequestError && sync.error.code === "conflict"
              ? "admin.mirror.syncOff"
              : isOutcomeUnknown(sync.error)
                ? "shell.unknown.page"
                : "admin.mirror.syncError",
          )}
        </p>
      )}
      {query.isPending ? (
        <Panel title={t("admin.mirror.panel")}>
          <PanelMessage>{t("admin.mirror.loading")}</PanelMessage>
        </Panel>
      ) : query.isError ? (
        <Panel
          title={t("admin.mirror.panel")}
          bodyClassName="flex flex-col items-start gap-3 p-[18px]"
        >
          <p role="alert" className="text-sm">
            {t("admin.mirror.loadError")}
          </p>
          <Button onClick={() => void query.refetch()}>{t("admin.mirror.retry")}</Button>
        </Panel>
      ) : (
        <MirrorStatusPanels status={query.data} />
      )}
    </AdminPage>
  );
}

function MirrorStatusPanels({ status }: { readonly status: MirrorStatusResponse }) {
  const { t } = useTranslation();
  return (
    <>
      {!status.configured && <OffNote status={status} />}
      <Panel title={t("admin.mirror.panel")} bodyClassName="flex flex-col gap-4 p-[18px] text-sm">
        <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label={t("admin.mirror.fields.state")}>
            <Chip>
              {t(hasNothingYet(status) ? "admin.mirror.state.nothing" : STATE_LABELS[status.state])}
            </Chip>
          </Fact>
          <Fact label={t("admin.mirror.fields.url")}>
            {status.url === null ? (
              <span className="text-text-3">{t("admin.mirror.notSet")}</span>
            ) : (
              <span className={MONO}>{status.url}</span>
            )}
          </Fact>
          <Fact label={t("admin.mirror.fields.token")}>
            <Chip>
              {t(
                status.credentialConfigured ? "admin.mirror.tokenSet" : "admin.mirror.tokenMissing",
              )}
            </Chip>
          </Fact>
          <Fact label={t("admin.mirror.fields.lastAttempt")}>
            <When value={status.lastAttemptAt} />
          </Fact>
          <Fact label={t("admin.mirror.fields.lastSuccess")}>
            <When value={status.lastSuccessAt} />
          </Fact>
        </dl>
        {status.lastError !== null && <FailureNote error={status.lastError} />}
        <p className="text-text-2">{t("admin.mirror.hint")}</p>
      </Panel>
      <RefsPanel status={status} />
    </>
  );
}

/**
 * "Die Spiegelung ist aus." with the variables still to set, and the guide link
 * (git-and-mirror.md "Push mirror").
 */
function OffNote({ status }: { readonly status: MirrorStatusResponse }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const urlMissing = status.missing.includes(MIRROR_VARIABLES.url);
  const tokenMissing = status.missing.includes(MIRROR_VARIABLES.token);
  const key =
    urlMissing && tokenMissing
      ? "admin.mirror.off.both"
      : urlMissing
        ? "admin.mirror.off.url"
        : "admin.mirror.off.token";
  return (
    <AdminNote
      role="status"
      action={
        <Button asChild>
          <a href={GUIDE} hrefLang="en" target="_blank" rel="noopener noreferrer">
            {t("admin.mirror.guide")}
            {locale === "de" ? ` (${t("shell.help.english")})` : ""}
          </a>
        </Button>
      }
    >
      <Trans
        i18nKey={key}
        values={MIRROR_VARIABLES}
        components={{
          b: <b className="text-text" />,
          code: <code className="font-mono text-xs" />,
        }}
      />
    </AdminNote>
  );
}

/** The failing state: since when, the retry, and git's sanitised message in Plex Mono. */
function FailureNote(props: { readonly error: NonNullable<MirrorStatusResponse["lastError"]> }) {
  const { locale } = useLocale();
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border bg-surface-subtle px-3 py-2.5 text-[13px] text-text-2 leading-[19px]">
      <p>
        <Trans
          i18nKey="admin.mirror.failing"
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

/** "Gespiegelte Refs": the refs and commits of the last successful push. */
function RefsPanel({ status }: { readonly status: MirrorStatusResponse }) {
  const { t } = useTranslation();
  if (!status.configured) return null;
  return (
    <Panel
      title={t("admin.mirror.refs.panel")}
      hint={t("admin.mirror.refs.count", { count: status.refs.length })}
    >
      {status.refs.length === 0 ? (
        <PanelMessage>
          {t(hasNothingYet(status) ? "admin.mirror.refs.nothing" : "admin.mirror.refs.empty")}
        </PanelMessage>
      ) : (
        <div className="relative overflow-x-auto overflow-y-hidden">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-border border-b">
                <th scope="col" className={cn(HEAD, "px-[18px]")}>
                  {t("admin.mirror.refs.ref")}
                </th>
                <th scope="col" className={cn(HEAD, "pr-[18px]")}>
                  {t("admin.mirror.refs.commit")}
                </th>
              </tr>
            </thead>
            <tbody>
              {status.refs.map((ref) => (
                <tr key={ref.name} className="border-border border-b last:border-b-0">
                  <td className={cn(CELL, "px-[18px]")}>
                    <Link to="/r/$ref/landscape" params={{ ref: ref.name }} className={MONO}>
                      {ref.name}
                    </Link>
                  </td>
                  <td className={cn(CELL, "pr-[18px]")}>
                    <Link
                      to="/r/$ref/landscape"
                      params={{ ref: ref.commit }}
                      className="font-mono text-xs"
                      title={ref.commit}
                    >
                      {shortCommit(ref.commit)}
                    </Link>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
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

/** A time of the status in the browser's local time, or "noch keiner seit dem Start". */
function When(props: { readonly value: string | null }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  if (props.value === null) return <span className="text-text-3">{t("admin.mirror.never")}</span>;
  return <time dateTime={props.value}>{formatDateTime(locale, props.value)}</time>;
}
