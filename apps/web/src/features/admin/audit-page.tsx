import {
  type AiSwitch,
  AUDIT_KINDS,
  type AuditEntry,
  AuditKind,
  type AuditUser,
  ORIGINS,
  Origin,
  type ProposalRedactableField,
  type RoleMapping,
} from "@c4visual/api-contract";
import { type ElementKey, isReviewStatus } from "@c4visual/model";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { type ReactNode, useCallback, useId, useMemo, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { isForbidden } from "../../lib/auth";
import { DEFAULT_REF, shortCommit } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { formatDateTime } from "../account/api-tokens";
import { FilterSelect } from "../proposals/proposal-list-page";
import { ORIGIN_LABELS } from "../proposals/proposal-text";
import { compiledQuery } from "../views/compiled";
import { Chip, Segmented } from "../views/ui/panel";
import { AdminPage, useIsAdmin, useReloadSessionWhenForbidden } from "./admin-page";
import {
  AUDIT_PERIODS,
  type AuditCommits,
  type AuditPeriod,
  type AuditPerson,
  type AuditSearch,
  type AuditWhat,
  auditCommits,
  auditPaths,
  auditPerson,
  auditWhat,
  compactAuditSearch,
  DEFAULT_AUDIT_PERIOD,
  isAuditFiltered,
} from "./audit";
import { auditEventsQuery, auditUsersQuery } from "./queries";
import { lookUpDepartment } from "./role-mappings";
import { useMainDepartments, useMappingRole } from "./role-mappings-page";

const HEAD =
  "whitespace-nowrap py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-top";
const TEXT_LINK =
  "cursor-pointer border-0 bg-transparent p-0 text-[13px] text-accent underline hover:text-accent-hover";

const PERIOD_LABELS = {
  "24h": "admin.audit.period.day",
  "7d": "admin.audit.period.week",
  "30d": "admin.audit.period.month",
  all: "admin.audit.period.all",
} as const satisfies Record<AuditPeriod, string>;

const KIND_LABELS = {
  model: "admin.audit.kind.model",
  proposals: "admin.audit.kind.proposals",
  "role-mappings": "admin.audit.kind.roleMappings",
  "api-tokens": "admin.audit.kind.apiTokens",
  "role-assignments": "admin.audit.kind.roleAssignments",
  sessions: "admin.audit.kind.sessions",
  "ai-settings": "admin.audit.kind.aiSettings",
  interviews: "admin.audit.kind.interviews",
  mirror: "admin.audit.kind.mirror",
  mail: "admin.audit.kind.mail",
  "local-accounts": "admin.audit.kind.localAccounts",
  "colour-profiles": "admin.audit.kind.colourProfiles",
  "process-comments": "admin.audit.kind.processComments",
  "review-status": "admin.audit.kind.reviewStatus",
  pictures: "admin.audit.kind.pictures",
  documents: "admin.audit.kind.documents",
  "reader-reports": "admin.audit.kind.readerReports",
  knowledge: "admin.audit.kind.knowledge",
  areas: "admin.audit.kind.areas",
} as const satisfies Record<AuditKind, string>;

/** Company data goes into the sentences escaped, and is shown unescaped (no HTML from it). */
const ESCAPED = { interpolation: { escapeValue: true } } as const;

/**
 * `/admin/audit` (docs/design/README.md, "Administration · Protokoll"): who changed what through
 * which origin, newest first, in pages of 50 with "Weitere laden". The filters (period, kind,
 * origin, ref, person) live in the URL. Admins only: others get the "Nur für Administratoren."
 * note, and the server refuses the route anyway. No IP addresses anywhere (none are stored).
 */
export function AuditPage(props: {
  readonly search: AuditSearch;
  readonly onSearchChange: (search: AuditSearch) => void;
}) {
  const { t } = useTranslation();
  const admin = useIsAdmin();
  const { search } = props;
  const events = useInfiniteQuery({
    ...auditEventsQuery(compactAuditSearch(search)),
    enabled: admin,
  });
  const forbidden = isForbidden(events.error);
  useReloadSessionWhenForbidden(forbidden);
  const headingId = useId();
  const filtered = isAuditFiltered(search);
  const update = (change: Partial<AuditSearch>) =>
    props.onSearchChange(compactAuditSearch({ ...search, ...change }));
  const reset = () => props.onSearchChange({});
  const entries = events.data?.pages.flatMap((page) => page.events) ?? [];
  const retentionDays = events.data?.pages[0]?.retentionDays;

  let body: ReactNode;
  if (events.isPending) {
    body = (
      <p role="status" className="px-[18px] py-6 text-[13px] text-text-muted">
        {t("admin.audit.loading")}
      </p>
    );
  } else if (events.isError) {
    body = (
      <div className="flex flex-col items-start gap-3 px-[18px] py-6">
        <p role="alert" className="text-sm text-text-3">
          {t("admin.audit.loadError")}
        </p>
        <Button onClick={() => void events.refetch()}>{t("admin.audit.retry")}</Button>
      </div>
    );
  } else if (entries.length === 0) {
    body = (
      <div role="status" className="flex flex-wrap items-center gap-3 px-[18px] py-6">
        <p className="text-sm text-text-3">
          {t(filtered ? "admin.audit.emptyFiltered" : "admin.audit.empty")}
        </p>
        {filtered && (
          <button type="button" className={TEXT_LINK} onClick={reset}>
            {t("admin.audit.filter.reset")}
          </button>
        )}
      </div>
    );
  } else {
    body = (
      <>
        <AuditTable entries={entries} />
        {(events.hasNextPage || events.isFetchNextPageError) && (
          <div className="flex flex-wrap items-center gap-3 border-border border-t px-[18px] py-3">
            {events.isFetchNextPageError && (
              <span role="alert" className="text-[13px] text-text-3">
                {t("admin.errors.failed")}
              </span>
            )}
            {events.hasNextPage && (
              <Button
                disabled={events.isFetchingNextPage}
                onClick={() => void events.fetchNextPage()}
              >
                {events.isFetchingNextPage ? t("admin.audit.loadingMore") : t("admin.audit.more")}
              </Button>
            )}
          </div>
        )}
      </>
    );
  }

  return (
    <AdminPage
      title={t("admin.audit.title")}
      subtitle={
        retentionDays === undefined
          ? t("admin.audit.subtitle")
          : `${t("admin.audit.subtitle")} ${
              retentionDays === 0
                ? t("admin.audit.retentionNever")
                : t("admin.audit.retention", { count: retentionDays })
            }`
      }
      forbidden={forbidden}
    >
      <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-[18px] py-3.5">
          <h2 id={headingId} className="font-semibold text-base">
            {t("admin.audit.panel")}
          </h2>
          <Segmented<AuditPeriod>
            label={t("admin.audit.period.label")}
            options={AUDIT_PERIODS.map((period) => ({
              value: period,
              label: t(PERIOD_LABELS[period]),
            }))}
            value={search.period ?? DEFAULT_AUDIT_PERIOD}
            onChange={(period) => update({ period })}
          />
          <AuditFilters search={search} entries={entries} admin={admin} onChange={update} />
          {filtered && (
            <button type="button" className={TEXT_LINK} onClick={reset}>
              {t("admin.audit.filter.reset")}
            </button>
          )}
        </div>
        {body}
      </section>
    </AdminPage>
  );
}

/**
 * ART, HERKUNFT, REF and PERSON. PERSON offers the people of `listAuditUsers` in the
 * server's order (by name, deleted users last). A person a link sets but the list lacks (it is
 * loading, failed, or the user is new) stays an option, named from the loaded events, else by id,
 * so a filter that narrows the log stays visible.
 */
function AuditFilters(props: {
  readonly search: AuditSearch;
  readonly entries: readonly AuditEntry[];
  readonly admin: boolean;
  readonly onChange: (change: Partial<AuditSearch>) => void;
}) {
  const { t } = useTranslation();
  const refs = useRefs().data?.refs ?? [];
  const people = useQuery({ ...auditUsersQuery, enabled: props.admin }).data?.users ?? [];
  const { search } = props;
  const actor = search.actor;
  const listed = actor === undefined || people.some((user) => user.id === actor);
  const actorUser = listed
    ? undefined
    : props.entries
        .map((entry) => entry.actor)
        .find((user): user is AuditUser => user !== null && user.id === actor);
  const personOptions = [
    ...(actor === undefined || listed
      ? []
      : [{ value: actor, label: actorUser === undefined ? actor : personOption(t, actorUser) }]),
    ...people.map((user) => ({ value: user.id, label: personOption(t, user) })),
  ];
  return (
    <>
      <FilterSelect<AuditKind>
        label={t("admin.audit.kind.label")}
        value={search.kind}
        allLabel={t("admin.audit.kind.all")}
        options={AUDIT_KINDS.map((kind) => ({ value: kind, label: t(KIND_LABELS[kind]) }))}
        parse={(value) => parsed(AuditKind.safeParse(value))}
        onChange={(kind) => props.onChange({ kind })}
      />
      <FilterSelect<Origin>
        label={t("admin.audit.origin.label")}
        value={search.origin}
        allLabel={t("admin.audit.origin.all")}
        options={ORIGINS.map((origin) => ({ value: origin, label: t(ORIGIN_LABELS[origin]) }))}
        parse={(value) => parsed(Origin.safeParse(value))}
        onChange={(origin) => props.onChange({ origin })}
      />
      <FilterSelect<string>
        label={t("admin.audit.ref.label")}
        value={search.ref}
        allLabel={t("admin.audit.ref.all")}
        options={refs.map((ref) => ({ value: ref.name, label: ref.name }))}
        parse={(value) => value}
        onChange={(ref) => props.onChange({ ref })}
      />
      <FilterSelect<string>
        label={t("admin.audit.person.label")}
        value={actor}
        allLabel={t("admin.audit.person.all")}
        options={personOptions}
        parse={(value) => value}
        onChange={(next) => props.onChange({ actor: next })}
      />
    </>
  );
}

/**
 * An option of PERSON: the person as WER names them; a deleted user with the start of their id,
 * so two of them can be told apart ("Gelöschter Benutzer · 1c2d3e4f").
 */
function personOption(t: TFunction, user: AuditUser): string {
  const text = personText(t, auditPerson(user));
  return user.deleted ? `${text} · ${user.id.slice(0, 8)}` : text;
}

function parsed<T>(result: { success: true; data: T } | { success: false }): T | undefined {
  return result.success ? result.data : undefined;
}

/** A person's name, "Gelöschter Benutzer", the public demo's visitor, or the server itself. */
function personText(t: TFunction, person: AuditPerson): string {
  switch (person.kind) {
    case "name":
      return person.name;
    case "deleted":
      return t("admin.audit.deletedUser");
    case "visitor":
      return t("admin.publicDemoVisitor");
    case "server":
      return t("admin.audit.server");
  }
}

type RoleOf = (mapping: Pick<RoleMapping, "role" | "department">) => string;
/** A department's name on `main`, else its id. */
type DepartmentOf = (department: string) => string;
/** A process's name on `main`, else its id (#402). */
type ProcessOf = (process: string) => string;

function AuditTable(props: { readonly entries: readonly AuditEntry[] }) {
  const { t } = useTranslation();
  // `main`'s departments name a KeyUser grant ("Key-User (Vertrieb)") and an interview's
  // department; read only when needed.
  const departments = useMainDepartments(
    props.entries.some(
      (entry) =>
        entry.roleMapping !== null || entry.roleAssignment !== null || entry.interview != null,
    ),
  );
  const roleOf = useMappingRole(departments);
  // `main`'s processes name a review status change (#402); read only when needed.
  const main = useQuery({
    ...compiledQuery(DEFAULT_REF),
    enabled: props.entries.some((entry) => entry.reviewStatus != null),
  });
  const mainModel = main.data?.model;
  const processOf = useCallback<ProcessOf>(
    (process) => {
      const element = mainModel?.elements[process as ElementKey];
      return element?.kind === "process" ? element.name : process.replace(/^process:/, "");
    },
    [mainModel],
  );
  const departmentOf = useCallback<DepartmentOf>(
    (department) => {
      const id = department.replace(/^org:/, "");
      const found = lookUpDepartment(departments, id);
      return found.kind === "known" ? found.name : id;
    },
    [departments],
  );
  // STAND links a ref only while it exists now.
  const listed = useRefs().data?.refs;
  const refs = useMemo(
    () => (listed === undefined ? undefined : new Set(listed.map((ref) => ref.name))),
    [listed],
  );
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full min-w-[880px] border-collapse text-[13px]">
        <thead>
          <tr className="border-border border-b">
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              {t("admin.audit.column.time")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.audit.column.who")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.audit.column.what")}
            </th>
            <th scope="col" className={cn(HEAD, "px-2")}>
              {t("admin.audit.column.origin")}
            </th>
            <th scope="col" className={cn(HEAD, "px-[18px]")}>
              {t("admin.audit.column.commit")}
            </th>
          </tr>
        </thead>
        <tbody>
          {props.entries.map((entry) => (
            <AuditRow
              key={entry.id}
              entry={entry}
              roleOf={roleOf}
              departmentOf={departmentOf}
              processOf={processOf}
              refs={refs}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function AuditRow(props: {
  readonly entry: AuditEntry;
  readonly roleOf: RoleOf;
  readonly departmentOf: DepartmentOf;
  readonly processOf: ProcessOf;
  readonly refs: ReadonlySet<string> | undefined;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { entry } = props;
  return (
    <tr className="border-border border-b last:border-b-0" data-type={entry.type}>
      <td className={cn(CELL, "whitespace-nowrap px-[18px]")}>
        <time dateTime={entry.at}>{formatDateTime(locale, entry.at)}</time>
      </td>
      <td className={cn(CELL, "px-2")}>
        <span className="flex flex-col">
          <span>{personText(t, auditPerson(entry.actor))}</span>
          {entry.token !== null && (
            <span className="text-text-3 text-xs">
              {entry.token.name === null
                ? t("admin.audit.viaUnnamedToken")
                : t("admin.audit.viaToken", { name: entry.token.name })}
            </span>
          )}
        </span>
      </td>
      <td className={cn(CELL, "px-2")}>
        <WhatCell
          entry={entry}
          roleOf={props.roleOf}
          departmentOf={props.departmentOf}
          processOf={props.processOf}
        />
      </td>
      <td className={cn(CELL, "px-2")}>
        {entry.origin === null ? "–" : <Chip>{t(ORIGIN_LABELS[entry.origin])}</Chip>}
      </td>
      <td className={cn(CELL, "px-[18px]")}>
        <CommitCell commits={auditCommits(entry, props.refs)} />
      </td>
    </tr>
  );
}

/** WAS: one sentence, and for a ref update the disclosure of its changed paths. */
function WhatCell(props: {
  readonly entry: AuditEntry;
  readonly roleOf: RoleOf;
  readonly departmentOf: DepartmentOf;
  readonly processOf: ProcessOf;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const listId = useId();
  const what = auditWhat(props.entry);
  const { paths, total, more } = auditPaths(props.entry);
  return (
    <span className="flex flex-col items-start gap-1.5">
      <span>
        <Trans
          i18nKey={`admin.audit.what.${whatKey(what)}`}
          values={whatValues(t, what, props.roleOf, props.departmentOf, props.processOf)}
          components={{ code: <code className="break-all font-mono text-xs" /> }}
          tOptions={ESCAPED}
        />
        {total > 0 && (
          <>
            {" "}
            <button
              type="button"
              className={TEXT_LINK}
              aria-expanded={open}
              aria-controls={open ? listId : undefined}
              onClick={() => setOpen((value) => !value)}
            >
              {t("admin.audit.files", { count: total })}
            </button>
          </>
        )}
      </span>
      {open && (
        <ul id={listId} className="m-0 flex list-none flex-col gap-0.5 p-0">
          {paths.map((path) => (
            <li key={path} className="break-all font-mono text-text-2 text-xs">
              {path}
            </li>
          ))}
          {more > 0 && (
            <li className="text-text-3 text-xs">{t("admin.audit.moreFiles", { count: more })}</li>
          )}
        </ul>
      )}
    </span>
  );
}

type WhatKey = AuditWhat["key"] | "tokenCreatedOf" | "tokenRevokedOf";

/**
 * The fields' names in a `proposal-redact` sentence and a `proposal-edit` sentence.
 *
 */
const REDACT_FIELD_LABELS = {
  title: "proposals.redact.field.title",
  description: "proposals.redact.field.description",
  reason: "proposals.redact.field.reason",
} as const satisfies Record<ProposalRedactableField, string>;

/** The sentence's key: a token event about someone else's token names the owner. */
function whatKey(what: AuditWhat): WhatKey {
  if ((what.key === "tokenCreated" || what.key === "tokenRevoked") && what.owner !== undefined) {
    return `${what.key}Of`;
  }
  return what.key;
}

/** A weekday's text key: 1 Monday … 7 Sunday (the audit validated the range). */
function weekdayKey(weekday: number): "1" | "2" | "3" | "4" | "5" | "6" | "7" {
  return String(Math.min(7, Math.max(1, weekday))) as "1" | "2" | "3" | "4" | "5" | "6" | "7";
}

/**
 * The parts of a sentence: company data as it is, the app's own words translated; `count` as a
 * number, so the sentence takes its plural form.
 */
function whatValues(
  t: TFunction,
  what: AuditWhat,
  roleOf: RoleOf,
  departmentOf: DepartmentOf,
  processOf: ProcessOf,
): Record<string, string | number> {
  switch (what.key) {
    case "refChanged":
    case "refCreated":
    case "refDeleted":
      return { ref: what.ref };
    case "proposalCreated":
    case "proposalChanged":
    case "proposalDeleted":
    case "commentDeleted":
      return {
        proposal:
          what.title === null
            ? t("admin.audit.proposalNumber", { number: what.number })
            : t("admin.audit.proposalNamed", { number: what.number, title: what.title }),
      };
    case "proposalMerged":
      return { proposal: t("admin.audit.proposalNumber", { number: what.number }), ref: what.ref };
    case "proposalRedacted":
    case "proposalEdited":
      return {
        proposal:
          what.title === null
            ? t("admin.audit.proposalNumber", { number: what.number })
            : t("admin.audit.proposalNamed", { number: what.number, title: what.title }),
        fields: what.fields.map((field) => t(REDACT_FIELD_LABELS[field])).join(", "),
      };
    case "tokenCreated":
    case "tokenRevoked":
      return {
        token:
          what.token === null
            ? t("admin.audit.tokenUnnamed")
            : t("admin.audit.tokenNamed", { name: what.token }),
        ...(what.owner === undefined ? {} : { owner: personText(t, what.owner) }),
      };
    case "mappingCreated":
    case "mappingDeleted":
      return { group: what.group, role: roleOf({ role: what.role, department: what.department }) };
    case "assignmentCreated":
    case "assignmentDeleted":
      return {
        person: personText(t, what.person),
        role: roleOf({ role: what.role, department: what.department }),
      };
    case "sessionsEnded":
      return { person: personText(t, what.person), count: what.count };
    case "interviewInvited":
    case "interviewCancelled":
    case "interviewProposalRevoked":
    case "pendingBound":
    case "invitationMailed":
      return { person: personText(t, what.person), department: departmentOf(what.department) };
    case "pendingInvited":
    case "pendingRevoked":
    case "invitationMailedAddress":
      return { department: departmentOf(what.department) };
    case "aiSwitched":
    case "aiSwitchedUnseen": {
      const said = (names: readonly AiSwitch[], to: "switchedOn" | "switchedOff") =>
        names.map((name) =>
          t(`admin.audit.${to}`, {
            name: t(
              name === "enabled" ? "admin.aiSettings.title" : `admin.aiSettings.uses.${name}.label`,
            ),
          }),
        );
      return {
        switches: [...said(what.on, "switchedOn"), ...said(what.off, "switchedOff")].join(", "),
      };
    }
    case "aiConnectionChecked":
      // The outcome in the words of the AI settings page's chip.
      return { outcome: t(`admin.aiSettings.check.outcome.${what.outcome}.chip`) };
    case "briefingSaved":
    case "briefingRestored":
    case "briefingReset":
      return { version: what.version, from: what.restoredFrom ?? 0 };
    case "signInFailed":
      return { count: what.count };
    case "valueStreamReportMade":
    case "valueStreamIdeaDrafted":
      // The value stream's id as the DSL writes it, the commit short: the log has no names.
      return {
        stream: what.valueStream.replace(/^valueStream:/, ""),
        commit: what.commit.slice(0, 7),
      };
    case "valueStreamScheduleOff":
      return { stream: what.valueStream.replace(/^valueStream:/, "") };
    case "valueStreamScheduleSet":
      return {
        stream: what.valueStream.replace(/^valueStream:/, ""),
        weekday: t(`explore.processMap.report.schedule.weekday.${weekdayKey(what.weekday)}`),
      };
    case "localAccountCreated":
    case "localAccountPasswordReset":
    case "localAccountDisabled":
    case "localAccountEnabled":
    case "localAccountDeleted":
    case "localAccountPasswordChanged":
    case "localAccountPasswordChangedOwn":
      return { person: personText(t, what.person), username: what.username };
    case "processCommentDeleted":
    case "processCommentReplyDeleted":
      return {
        process: what.process.startsWith("process:") ? what.process.slice(8) : what.process,
      };
    case "documentConfirmed":
      return { document: what.document.replace(/^document:/, "") };
    case "pictureRemoved":
    case "pictureRemovedUnused":
    case "pictureAllowed":
      return { hash: what.hash };
    case "knowledgeCreate":
    case "knowledgeChange":
    case "knowledgeDelete":
    case "knowledgeBasis":
    case "knowledgeAiYes":
    case "knowledgeAiNo":
    case "knowledgeUse":
    case "knowledgeRefuse":
    case "knowledgeMove":
    case "knowledgeRemovePage":
    case "knowledgeCorrectFile":
    case "knowledgeReadSite":
    case "knowledgeUpdateSite":
    case "knowledgeSchedule":
      return { name: what.name, element: what.element.replace(/^element:/, "") };
    case "documentDrafted":
    case "readerReportDeleted":
      return { place: what.place };
    case "areaSwitchedOn":
    case "areaSwitchedOff":
      return { area: t(`areas.names.${what.area}`) };
    case "colourProfileCreated":
    case "colourProfileUpdated":
    case "colourProfileDeleted":
    case "colourProfileDefault":
      return { name: what.name };
    case "reviewStatusSet":
    case "reviewStatusRemoved":
      return {
        process: processOf(what.process),
        old: reviewStatusText(t, what.old),
        new: reviewStatusText(t, what.new),
        channel: t(`admin.audit.channel.${what.channel ?? "rest"}`),
      };
    case "mailQueued":
      return {
        person: personText(t, what.person),
        proposal:
          what.title === null
            ? t("admin.audit.proposalNumber", { number: what.number })
            : t("admin.audit.proposalNamed", { number: what.number, title: what.title }),
        kind: t(`admin.audit.mailKind.${what.kind}`),
      };
    case "aiSettingsChanged":
    case "mirrorSynced":
    case "mailTested":
    case "signedInLocal":
    case "signedInOidc":
    case "readerReportHelp":
    case "unknown":
      return {};
  }
}

/** A review status in words: the built-in value's label, an own value as written, „ohne Status“. */
function reviewStatusText(t: TFunction, status: string | null): string {
  if (status === null) return t("admin.audit.noStatus");
  return isReviewStatus(status) ? t(`review_status.${status}`, { ns: "enums" }) : status;
}

/**
 * STAND: the ref in Plex Mono, linked to its landscape while it exists, and `a1b2c3d → e4f5a6b`
 * with each commit linked to its landscape ("neu" when the ref was created).
 */
function CommitCell(props: { readonly commits: AuditCommits | undefined }) {
  const { t } = useTranslation();
  const { commits } = props;
  if (commits === undefined) return "–";
  const mono = "font-mono text-xs";
  return (
    <span className="flex flex-col gap-0.5">
      {commits.exists ? (
        <Link
          to="/r/$ref/landscape"
          params={{ ref: commits.ref }}
          className={cn(mono, "inline-flex min-h-6 min-w-6 items-center break-all")}
        >
          {commits.ref}
        </Link>
      ) : (
        <span className={cn(mono, "break-all")}>{commits.ref}</span>
      )}
      <span className="whitespace-nowrap text-text-3 text-xs">
        {commits.single !== true && (
          <>
            <CommitLink commit={commits.old} fallback={t("admin.audit.commitNew")} />
            {" → "}
          </>
        )}
        <CommitLink commit={commits.new} fallback={t("admin.audit.commitDeleted")} />
      </span>
    </span>
  );
}

function CommitLink(props: { readonly commit: string | null; readonly fallback: string }) {
  if (props.commit === null) return props.fallback;
  return (
    <Link
      to="/r/$ref/landscape"
      params={{ ref: props.commit }}
      className="inline-flex min-h-6 min-w-6 items-center font-mono text-xs"
      title={props.commit}
    >
      {shortCommit(props.commit)}
    </Link>
  );
}
