import {
  KNOWLEDGE_VARIABLES,
  type KnowledgeContainerResponse,
  type KnowledgeJobReason,
  type KnowledgeJobStatus,
} from "@c4visual/api-contract";
import { useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { ApiRequestError, orUnknown } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { docsUrl } from "../../lib/help";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../account/api-tokens";
import { Chip, Panel, PanelMessage } from "../views/ui/panel";
import { AdminNote, AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import {
  KNOWLEDGE_IDLE_POLL_MS,
  knowledgeContainerQuery,
  knowledgeIndexQuery,
  knowledgeStateLabel,
  useRebuildKnowledgeIndex,
  useStartKnowledgeSelfTest,
} from "./knowledge-query";

const GUIDE = "operate/knowledge-container";
const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-top";

const REASON_LABELS = {
  unreachable: "admin.knowledge.reason.unreachable",
  stalled: "admin.knowledge.reason.stalled",
  refused: "admin.knowledge.reason.refused",
  error: "admin.knowledge.reason.error",
  limit: "admin.knowledge.reason.limit",
  "file-too-large": "admin.knowledge.reason.fileTooLarge",
  "file-too-slow": "admin.knowledge.reason.fileTooSlow",
  "file-needed-again": "admin.knowledge.reason.fileNeededAgain",
} as const satisfies Record<KnowledgeJobReason, string>;

/**
 * `/admin/knowledge-container` (docs/design/README.md, "Administration · Wissens-Container"; ADR-0053 §3): whether the
 * optional second container is there, its version, its jobs, and the self-test. It is set up in the server's environment,
 * so the page changes nothing about it. Admins only, as the page of the mirror.
 */
export function KnowledgeContainerPage() {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const query = useQuery({ ...knowledgeContainerQuery, enabled: admin });
  const start = useStartKnowledgeSelfTest();
  const forbidden = isForbidden(query.error) || isForbidden(start.error);
  useReloadSessionWhenForbidden(forbidden);
  const status = query.data;
  const testing = status?.jobs.find((job) => job.kind === "self-test");

  return (
    <AdminPage
      title={t("admin.knowledge.title")}
      subtitle={t("admin.knowledge.subtitle")}
      action={
        status?.state === "connected" ? (
          <Button
            variant="primary"
            disabled={start.isPending || testing !== undefined}
            onClick={() => start.mutate(undefined, { onError: () => void query.refetch() })}
          >
            {t("admin.knowledge.startSelfTest")}
          </Button>
        ) : undefined
      }
      forbidden={forbidden}
    >
      {start.isError && !isForbidden(start.error) && (
        <p role="alert" className="text-error-text text-sm">
          {t(
            start.error instanceof ApiRequestError && start.error.code === "conflict"
              ? "admin.knowledge.startGone"
              : orUnknown(start.error, "admin.knowledge.startError"),
          )}
        </p>
      )}
      {query.isPending ? (
        <Panel title={t("admin.knowledge.panel")}>
          <PanelMessage>{t("admin.knowledge.loading")}</PanelMessage>
        </Panel>
      ) : status === undefined ? (
        <Panel
          title={t("admin.knowledge.panel")}
          bodyClassName="flex flex-col items-start gap-3 p-[18px]"
        >
          <p role="alert" className="text-sm">
            {t("admin.knowledge.loadError")}
          </p>
          <Button onClick={() => void query.refetch()}>{t("admin.knowledge.retry")}</Button>
        </Panel>
      ) : (
        <>
          <StateNote status={status} />
          <StatusPanel status={status} testing={testing} />
          {status.state !== "off" && <JobsPanel jobs={status.jobs} />}
          <SearchPanel meaning={status.meaning} awaited={status.awaited} />
        </>
      )}
    </AdminPage>
  );
}

/** What is wrong and what to do; nothing while the container is connected, or may be in a moment. */
function StateNote({ status }: { readonly status: KnowledgeContainerResponse }) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const asked = status.refusedAt !== null;
  // Quiet, and somebody asks with a wrong credential: that may well be the container.
  if (status.awaited || (status.state === "connected" && !(status.quiet && asked))) return null;
  const key = (
    {
      off: asked ? "admin.knowledge.note.offButAsked" : "admin.knowledge.note.off",
      waiting: asked ? "admin.knowledge.note.refused" : "admin.knowledge.note.waiting",
      unreachable: asked ? "admin.knowledge.note.refused" : "admin.knowledge.note.unreachable",
      version: "admin.knowledge.note.version",
      connected: "admin.knowledge.note.refused",
    } as const
  )[status.state];
  return (
    <AdminNote
      role="status"
      action={
        <Button asChild>
          <a
            href={docsUrl(locale === "de" ? `de/${GUIDE}` : GUIDE)}
            target="_blank"
            rel="noopener noreferrer"
          >
            {t("admin.knowledge.guide")}
          </a>
        </Button>
      }
    >
      <Trans
        i18nKey={key}
        values={{
          ...KNOWLEDGE_VARIABLES,
          version: status.version,
          serverVersion: status.serverVersion,
          since: status.lastContactAt === null ? "" : formatDateTime(locale, status.lastContactAt),
          asked: status.refusedAt === null ? "" : formatDateTime(locale, status.refusedAt),
        }}
        components={{
          b: <b className="text-text" />,
          code: <code className="font-mono text-xs" />,
        }}
      />
    </AdminNote>
  );
}

/** How far the index of the search is; it works without the container, too. */
function SearchPanel(props: Pick<KnowledgeContainerResponse, "meaning" | "awaited">) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  // Also when it is complete: content comes in while the page is open, and what the meaning needs is computed long after the words are there.
  const { data: index } = useQuery({
    ...knowledgeIndexQuery,
    refetchInterval: KNOWLEDGE_IDLE_POLL_MS,
  });
  const rebuild = useRebuildKnowledgeIndex();
  if (index === undefined) return null;
  const meaning = props.awaited && props.meaning === "no-container" ? "awaited" : props.meaning;
  const passages = index.passages.toLocaleString(locale);
  return (
    <Panel
      title={t("admin.knowledge.search.panel")}
      bodyClassName="flex flex-col items-start gap-3 p-[18px] text-sm"
    >
      <p role="status">
        {t(index.complete ? "admin.knowledge.search.complete" : "admin.knowledge.search.building", {
          passages,
        })}
      </p>
      <p>
        {t(`admin.knowledge.search.meaning.${meaning}`, {
          passages,
          vectors: index.vectors.toLocaleString(locale),
        })}
      </p>
      <p className="text-text-2">{t("admin.knowledge.search.hint")}</p>
      {rebuild.isError && (
        <p role="alert" className="text-error-text">
          {t(orUnknown(rebuild.error, "admin.knowledge.search.error", "page"))}
        </p>
      )}
      <Button disabled={rebuild.isPending} onClick={() => rebuild.mutate()}>
        {t("admin.knowledge.search.rebuild")}
      </Button>
    </Panel>
  );
}

function StatusPanel(props: {
  readonly status: KnowledgeContainerResponse;
  /** The self-test that waits or runs. */
  readonly testing: KnowledgeJobStatus | undefined;
}) {
  const { t } = useTranslation();
  const { status } = props;
  return (
    <Panel title={t("admin.knowledge.panel")} bodyClassName="flex flex-col gap-4 p-[18px] text-sm">
      <dl className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Fact label={t("admin.knowledge.fields.state")}>
          <Chip>{t(knowledgeStateLabel(status))}</Chip>
        </Fact>
        <Fact label={t("admin.knowledge.fields.version")}>
          {status.version === null ? (
            <span className="text-text-3">{t("admin.knowledge.unknown")}</span>
          ) : (
            <span className="break-all">{status.version}</span>
          )}
        </Fact>
        <Fact label={t("admin.knowledge.fields.lastContact")}>
          {status.lastContactAt === null ? (
            <span className="text-text-3">{t("admin.knowledge.never")}</span>
          ) : (
            <When value={status.lastContactAt} />
          )}
        </Fact>
        <Fact label={t("admin.knowledge.fields.selfTest")}>
          <SelfTest job={status.selfTest} open={props.testing} />
        </Fact>
      </dl>
      <p className="text-text-2">{t("admin.knowledge.hint")}</p>
    </Panel>
  );
}

/** The last self-test: when, and whether everything came back. A screen reader hears the result when it is there. */
function SelfTest(props: {
  readonly job: KnowledgeJobStatus | null;
  readonly open: KnowledgeJobStatus | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { job } = props;
  const text = props.open
    ? t(
        props.open.status === "running"
          ? "admin.knowledge.selfTest.running"
          : "admin.knowledge.selfTest.waiting",
      )
    : job === null || job.endedAt === null
      ? t("admin.knowledge.selfTest.none")
      : job.status === "done"
        ? t("admin.knowledge.selfTest.done", { at: formatDateTime(locale, job.endedAt) })
        : t("admin.knowledge.selfTest.failed", {
            at: formatDateTime(locale, job.endedAt),
            reason: job.reason === null ? "" : t(REASON_LABELS[job.reason]),
          });
  return <span role="status">{text}</span>;
}

/** Running jobs first, then the waiting ones. */
function JobsPanel({ jobs }: { readonly jobs: readonly KnowledgeJobStatus[] }) {
  const { t } = useTranslation();
  return (
    <Panel
      title={t("admin.knowledge.jobs.panel")}
      hint={t("admin.knowledge.jobs.count", { count: jobs.length })}
    >
      {jobs.length === 0 ? (
        <PanelMessage>{t("admin.knowledge.jobs.empty")}</PanelMessage>
      ) : (
        <div className="relative overflow-x-auto overflow-y-hidden">
          <table className="w-full border-collapse text-[13px]">
            <thead>
              <tr className="border-border border-b">
                <th scope="col" className={cn(HEAD, "px-[18px]")}>
                  {t("admin.knowledge.jobs.kind")}
                </th>
                <th scope="col" className={cn(HEAD, "pr-[18px]")}>
                  {t("admin.knowledge.jobs.status")}
                </th>
                <th scope="col" className={cn(HEAD, "pr-[18px]")}>
                  {t("admin.knowledge.jobs.since")}
                </th>
                <th scope="col" className={cn(HEAD, "pr-[18px] text-right")}>
                  {t("admin.knowledge.jobs.batches")}
                </th>
              </tr>
            </thead>
            <tbody>
              {jobs.map((job) => (
                <tr key={job.id} className="border-border border-b last:border-b-0">
                  <td className={cn(CELL, "px-[18px]")}>{t(`admin.knowledge.kind.${job.kind}`)}</td>
                  <td className={cn(CELL, "pr-[18px]")}>
                    {t(
                      job.status === "running"
                        ? "admin.knowledge.jobs.running"
                        : "admin.knowledge.jobs.waiting",
                    )}
                  </td>
                  <td className={cn(CELL, "pr-[18px]")}>
                    <When value={job.startedAt ?? job.createdAt} />
                  </td>
                  <td className={cn(CELL, "pr-[18px] text-right tabular-nums")}>{job.batches}</td>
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

function When(props: { readonly value: string }) {
  const { locale } = useLocale();
  return <time dateTime={props.value}>{formatDateTime(locale, props.value)}</time>;
}
