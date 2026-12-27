import {
  OrgKeySchema,
  PROPOSAL_ORIGINS,
  ProposalContents,
  type ProposalListItem,
  ProposalOrigin,
  refKind,
  WritableRef,
} from "@c4visual/api-contract";
import type { CompanyModel, OrgKey } from "@c4visual/model";
import { useInfiniteQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { MessageSquareIcon } from "lucide-react";
import { type ReactNode, useId } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useLocale } from "../../i18n/use-locale";
import { useRefs, useSession } from "../../lib/api";
import { shortCommit } from "../../lib/refs";
import { fullTime, relativeTime } from "../../lib/relative-time";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { departmentOptions, diagnosticLabels } from "../diagnostics/render";
import { UploadButton } from "../upload/upload-provider";
import { useCompiled } from "../views/compiled";
import { Chip, Segmented } from "../views/ui/panel";
import {
  type ImportMarks,
  ImportMergeBar,
  ImportMergeResult,
  MarkAll,
  MarkOne,
  useImportMerge,
} from "./import-merge";
import { localReviewCount } from "./local-elements";
import { changesLine, keyUserLine } from "./proposal-line";
import { ProposalLineText, When } from "./proposal-line-text";
import {
  compactSearch,
  isFiltered,
  type ListFilters,
  type ListScope,
  type ListStatus,
  listDefaults,
  listedProposals,
  listFilters,
  type ProposalListSearch,
  statusTotal,
} from "./proposal-list-search";
import { isRedacted, REDACTED_TEXT_KEYS } from "./proposal-redact";
import { ORIGIN_LABELS, originLabel, statusChip, userName } from "./proposal-text";
import { answersOf, proposalListQuery, whileConflictPending } from "./queries";
import { ReviewTabs } from "./review-tabs";

const HEAD = "px-2 py-2 font-medium whitespace-nowrap";
const CELL = "px-2 py-3 align-top";

/**
 * "Prüfung", tab Vorschläge (`/r/$ref/review`, Review design): the change proposals with number,
 * title and its line (what it changes; in Key-User mode a Rückfrage or how it ended),
 * author, departments, origin, target (Expert), last update, comments and status chips
 * ("veraltet" when the target moved, "Konflikt" when the merge would conflict), an `accent` dot
 * before unread rows. Filters live in the
 * URL; a missing one takes the audience's default (`listDefaults`). Pages of `PROPOSAL_PAGE_SIZE`,
 * "Weitere laden" for the next. Proposals are not per ref: `$ref` only keeps the views' ref and
 * names the departments.
 */
export function ProposalListPage(props: {
  readonly currentRef: string;
  readonly search: ProposalListSearch;
  readonly onSearchChange: (search: ProposalListSearch) => void;
}) {
  const { t } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const session = useSession().data;
  const headingId = useId();
  const { currentRef, search } = props;
  const expert = audience === "expert";

  const viewer = {
    userId: session?.user.id ?? "",
    departments: session?.departments ?? [],
  };
  const filters = listFilters(search, audience);
  const list = useInfiniteQuery({
    ...proposalListQuery(filters, viewer),
    refetchInterval: ({ state }) =>
      whileConflictPending(
        state.data?.pages.flatMap(({ proposals }) => proposals),
        answersOf(state),
      ),
  });
  const merged = list.data === undefined ? undefined : listedProposals(list.data.pages);
  // The server's totals: the list's own count, and "Offen · n | Geschlossen · n".
  const totals = merged?.totals;

  // The compiled model of the ref names the departments (Key-Users and Management by name).
  const compiled = useCompiled(currentRef).data;
  const model = compiled?.model;
  const labels = diagnosticLabels(model, "management");
  const departmentName = (key: OrgKey) => labels.element(key);

  const defaults = listDefaults(audience, search);
  const wordImport = filters.import;
  const together = useImportMerge(wordImport, merged?.proposals ?? []);
  // The mode's controls, plus the control of any filter the URL sets that the mode would hide
  // (a link shared from Expert mode): every filter that narrows the list stays visible.
  const shows = {
    scope: audience === "keyuser" || filters.scope !== defaults.scope,
    department: audience !== "keyuser" || filters.department !== undefined,
    origin: expert || filters.origin !== undefined,
    target: expert || filters.target !== undefined,
  };
  const update = (change: Partial<ProposalListSearch>) => {
    const next = { ...search, ...change };
    props.onSearchChange(
      compactSearch({
        ...next,
        status: next.status === defaults.status ? undefined : next.status,
        scope: next.scope === defaults.scope ? undefined : next.scope,
      }),
    );
  };

  let body: ReactNode;
  if (list.isPending) {
    body = <Message role="status">{t("proposals.list.loading")}</Message>;
  } else if (merged === undefined) {
    body = <Message role="alert">{t("proposals.list.error")}</Message>;
  } else if (merged.proposals.length === 0) {
    body = (
      <EmptyState
        status={filters.status}
        filtered={isFiltered(search, audience)}
        onReset={() => props.onSearchChange({})}
      />
    );
  } else {
    body = (
      <ProposalTable
        currentRef={currentRef}
        proposals={merged.proposals}
        filters={filters}
        userId={viewer.userId}
        departmentName={departmentName}
        model={model}
        locale={locale}
        marks={together.offered ? together : undefined}
      />
    );
  }

  return (
    <>
      <PageHeader
        eyebrow={t("proposals.page.eyebrow")}
        title={t("proposals.page.title")}
        subtitle={t("proposals.page.subtitle")}
        actions={<UploadButton variant="secondary" />}
      />
      <div className="flex flex-col gap-4">
        <ReviewTabs
          currentRef={currentRef}
          active="proposals"
          proposals={
            totals === undefined ? undefined : { count: statusTotal(totals, filters.status) }
          }
          local={
            compiled === undefined
              ? undefined
              : { count: localReviewCount(compiled.model, compiled.diagnostics) }
          }
        />
        <section aria-labelledby={headingId} className="rounded-xl border border-border bg-surface">
          <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
            <h2 id={headingId} className="font-semibold text-base">
              {t("proposals.list.heading")}
            </h2>
            {expert && (
              <Segmented
                label={t("proposals.list.filter.status.label")}
                options={[
                  {
                    value: "open",
                    label:
                      totals === undefined
                        ? t("proposals.list.filter.status.open")
                        : t("proposals.list.filter.status.openCount", {
                            count: statusTotal(totals, "open"),
                          }),
                  },
                  {
                    value: "closed",
                    label:
                      totals === undefined
                        ? t("proposals.list.filter.status.closed")
                        : t("proposals.list.filter.status.closedCount", {
                            count: statusTotal(totals, "closed"),
                          }),
                  },
                ]}
                value={filters.status === "all" ? undefined : filters.status}
                onChange={(status) => update({ status })}
              />
            )}
            {shows.scope && (
              <Segmented<ListScope>
                label={t("proposals.list.filter.scope.label")}
                options={[
                  {
                    value: "mine",
                    label:
                      viewer.departments.length === 0
                        ? t("proposals.list.filter.scope.mine")
                        : t("proposals.list.filter.scope.mineAnd", {
                            departments: viewer.departments.map(departmentName).join(", "),
                          }),
                  },
                  { value: "all", label: t("proposals.list.filter.scope.all") },
                ]}
                value={filters.scope}
                onChange={(scope) => update({ scope })}
              />
            )}
            <span className="flex-1" />
            {!expert && (
              <FilterSelect<ListStatus>
                label={t("proposals.list.filter.status.label")}
                value={filters.status}
                options={[
                  { value: "all", label: t("proposals.list.filter.status.all") },
                  { value: "open", label: t("proposals.list.filter.status.open") },
                  { value: "closed", label: t("proposals.list.filter.status.closed") },
                ]}
                parse={(value) =>
                  value === "open" || value === "closed" || value === "all" ? value : undefined
                }
                onChange={(status) => update({ status })}
              />
            )}
            {shows.department && (
              <FilterSelect<OrgKey>
                label={t("proposals.list.filter.department.label")}
                value={filters.department}
                allLabel={t("proposals.list.filter.department.all")}
                options={departmentOptions(model, labels, locale).map((option) => ({
                  value: option.key,
                  label: option.label,
                }))}
                parse={(value) => parsed(OrgKeySchema.safeParse(value))}
                onChange={(department) => update({ department })}
              />
            )}
            <FilterSelect<ProposalContents>
              label={t("proposals.documents.filter.label")}
              value={filters.contents}
              allLabel={t("proposals.documents.filter.all")}
              options={[{ value: "documents", label: t("proposals.documents.filter.only") }]}
              parse={(value) => parsed(ProposalContents.safeParse(value))}
              onChange={(contents) => update({ contents })}
            />
            {shows.origin && (
              <FilterSelect<ProposalOrigin>
                label={t("proposals.list.filter.origin.label")}
                value={filters.origin}
                allLabel={t("proposals.list.filter.origin.all")}
                options={PROPOSAL_ORIGINS.map((origin) => ({
                  value: origin,
                  label: t(ORIGIN_LABELS[origin]),
                }))}
                parse={(value) => parsed(ProposalOrigin.safeParse(value))}
                onChange={(origin) => update({ origin })}
              />
            )}
            {shows.target && (
              <TargetSelect value={filters.target} onChange={(target) => update({ target })} />
            )}
          </div>
          {wordImport !== undefined && (
            <div className="flex flex-wrap items-center gap-3 border-border border-b bg-surface-subtle px-4 py-3">
              <span className="font-semibold text-[13px]">{t("proposals.import.title")}</span>
              {together.offered && (
                <ImportMergeBar merge={together} departmentName={departmentName} />
              )}
              <span className="flex-1" />
              <Button onClick={() => update({ import: undefined })}>
                {t("proposals.import.clear")}
              </Button>
            </div>
          )}
          <ImportMergeResult result={together.result} currentRef={currentRef} />
          {body}
          {merged !== undefined && (merged.proposals.length > 0 || merged.hasMore) && (
            <div className="flex flex-wrap items-center gap-3 border-border border-t px-4 py-2.5 text-text-muted text-xs leading-[18px]">
              {merged.proposals.length > 0 && (
                <>
                  <span>
                    {t(COUNT_KEYS[filters.status], {
                      count:
                        totals === undefined
                          ? merged.proposals.length
                          : statusTotal(totals, filters.status),
                    })}
                  </span>
                  <span className="flex-1" />
                  <span>{t("proposals.list.legend")}</span>
                </>
              )}
              {list.isFetchNextPageError && (
                <span role="alert" className="text-error-text">
                  {t("proposals.list.moreError")}
                </span>
              )}
              {merged.hasMore && (
                <Button
                  disabled={list.isFetchingNextPage}
                  onClick={() => void list.fetchNextPage()}
                >
                  {t("proposals.list.more")}
                </Button>
              )}
            </div>
          )}
        </section>
      </div>
    </>
  );
}

function parsed<T>(result: { success: true; data: T } | { success: false }): T | undefined {
  return result.success ? result.data : undefined;
}

function Message(props: { readonly role: "status" | "alert"; readonly children: ReactNode }) {
  return (
    <p role={props.role} className="px-4 py-6 text-sm text-text-3">
      {props.children}
    </p>
  );
}

/** The footer's count, "5 offene Vorschläge · zuletzt geändert zuerst" (Review design). */
const COUNT_KEYS = {
  open: "proposals.list.countOpen",
  closed: "proposals.list.countClosed",
  all: "proposals.list.count",
} as const satisfies Record<ListStatus, string>;

const EMPTY_TITLES = {
  open: "proposals.list.empty.open",
  closed: "proposals.list.empty.closed",
  all: "proposals.list.empty.all",
} as const satisfies Record<ListStatus, string>;

/** No proposal: a short text, and with filters a neutral note with "Filter zurücksetzen". */
function EmptyState(props: {
  readonly status: ListStatus;
  readonly filtered: boolean;
  readonly onReset: () => void;
}) {
  const { t } = useTranslation();
  return (
    <div role="status" className="flex flex-col gap-3 p-4">
      <p className="font-semibold text-sm">{t(EMPTY_TITLES[props.status])}</p>
      <p className="text-[13px] text-text-3 leading-[19px]">{t("proposals.list.empty.hint")}</p>
      {props.filtered && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg bg-surface-subtle px-3 py-2.5 text-[13px] leading-[19px]">
          <span className="flex-[1_1_360px]">{t("proposals.list.empty.filtered")}</span>
          <Button onClick={props.onReset}>{t("proposals.list.filter.reset")}</Button>
        </div>
      )}
    </div>
  );
}

/** A filter select in the form style of the designs (40px, `border-input`, radius 8). */
export function FilterSelect<T extends string>(props: {
  readonly label: string;
  /** A visible label above a full-width select inside the compact filter popover. */
  readonly stacked?: boolean;
  readonly value: T | undefined;
  /** The "all" option (`undefined`); without it, `value` always names an option. */
  readonly allLabel?: string;
  readonly options: readonly { readonly value: T; readonly label: string }[];
  readonly parse: (value: string) => T | undefined;
  readonly onChange: (value: T | undefined) => void;
}) {
  const id = useId();
  // A value from the URL that is not an option (a department the model lacks) still shows.
  const options =
    props.value === undefined || props.options.some((option) => option.value === props.value)
      ? props.options
      : [...props.options, { value: props.value, label: props.value }];
  return (
    <span className={props.stacked ? "flex min-w-0 flex-col gap-1.5" : "inline-flex items-center"}>
      <label htmlFor={id} className={props.stacked ? "text-[13px] text-text-3" : "sr-only"}>
        {props.label}
      </label>
      <select
        id={id}
        value={props.value ?? ""}
        onChange={(event) => {
          const value = event.currentTarget.value;
          props.onChange(value === "" ? undefined : props.parse(value));
        }}
        className={cn(
          "min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text",
          props.stacked && "w-full min-w-0",
        )}
      >
        {props.allLabel !== undefined && <option value="">{props.allLabel}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </span>
  );
}

/** "Ziel" (Expert): `main` and the scenarios of the ref list. */
function TargetSelect(props: {
  readonly value: WritableRef | undefined;
  readonly onChange: (target: WritableRef | undefined) => void;
}) {
  const { t } = useTranslation();
  const refs = useRefs().data?.refs ?? [];
  const targets = refs
    .map((ref) => ref.name)
    .filter((name) => refKind(name) === "main" || refKind(name) === "scenario");
  return (
    <FilterSelect<WritableRef>
      label={t("proposals.list.filter.target.label")}
      value={props.value}
      allLabel={t("proposals.list.filter.target.all")}
      options={targets.map((name) => ({ value: name, label: name }))}
      parse={(value) => parsed(WritableRef.safeParse(value))}
      onChange={props.onChange}
    />
  );
}

/**
 * The proposals as rows. Under the title its line: what it changes (`changesLine`), in
 * Key-User mode a Rückfrage with its time or how it ended (`keyUserLine`); `model` names the
 * elements. Expert mode adds the branch and head under it and the target column (both in Plex
 * Mono); "Abteilungen" is left out while a Key-User looks at their own.
 */
function ProposalTable(props: {
  readonly currentRef: string;
  readonly proposals: readonly ProposalListItem[];
  readonly filters: ListFilters;
  readonly userId: string;
  readonly departmentName: (key: OrgKey) => string;
  readonly model: CompanyModel | undefined;
  readonly locale: string;
  /** Of a Word import: which of its proposals are marked to be accepted together. */
  readonly marks?: ImportMarks | undefined;
}) {
  const { t } = useTranslation();
  const { audience } = useAudience();
  const expert = audience === "expert";
  const departmentsColumn = expert || props.filters.scope === "all";
  const now = new Date();
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table className="w-full border-collapse text-[13px] leading-[19px]">
        <thead>
          <tr className="text-left text-text-muted text-xs">
            {props.marks !== undefined && (
              <th scope="col" className="w-8 py-2 pr-0 pl-4">
                <MarkAll marks={props.marks} />
              </th>
            )}
            <th scope="col" className="w-3 py-2 pr-0 pl-4">
              <span className="sr-only">{t("proposals.list.column.unread")}</span>
            </th>
            <th scope="col" className={HEAD}>
              {t("proposals.list.column.number")}
            </th>
            <th scope="col" className={HEAD}>
              {t("proposals.list.column.proposal")}
            </th>
            <th scope="col" className={HEAD}>
              {t("proposals.list.column.author")}
            </th>
            {departmentsColumn && (
              <th scope="col" className={HEAD}>
                {t("proposals.list.column.departments")}
              </th>
            )}
            <th scope="col" className={HEAD}>
              {t("proposals.list.column.origin")}
            </th>
            {expert && (
              <th scope="col" className={HEAD}>
                {t("proposals.list.column.target")}
              </th>
            )}
            <th scope="col" className={HEAD}>
              {t("proposals.list.column.updated")}
            </th>
            <th scope="col" className="px-2 py-2">
              <span className="sr-only">{t("proposals.list.column.comments")}</span>
            </th>
            <th scope="col" className={cn(HEAD, "pr-4 text-right")}>
              {t("proposals.list.column.status")}
            </th>
          </tr>
        </thead>
        <tbody>
          {props.proposals.map((proposal) => {
            const chip = statusChip(proposal);
            const line = audience === "keyuser" ? keyUserLine(proposal) : changesLine(proposal);
            const updated = relativeTime(new Date(proposal.updatedAt), now, props.locale);
            const departments = [
              ...proposal.departments.map(props.departmentName),
              ...(proposal.touchesCatalog ? [t("proposals.list.catalog")] : []),
            ];
            return (
              <tr
                key={proposal.number}
                className="border-border border-t"
                data-proposal={proposal.number}
              >
                {props.marks !== undefined && (
                  <td className="w-8 py-3 pr-0 pl-4 align-top">
                    <MarkOne marks={props.marks} proposal={proposal} />
                  </td>
                )}
                <td className="w-3 py-3 pr-0 pl-4 align-top">{proposal.unread && <UnreadDot />}</td>
                <td className={cn(CELL, "whitespace-nowrap")}>
                  <span className="text-text-3">#{proposal.number}</span>
                </td>
                <td className={cn(CELL, "min-w-[220px]")}>
                  <Link
                    to="/r/$ref/review/proposals/$number"
                    params={{ ref: props.currentRef, number: String(proposal.number) }}
                    className="font-semibold text-text no-underline hover:text-accent"
                  >
                    {isRedacted(proposal, "title") ? t(REDACTED_TEXT_KEYS.title) : proposal.title}
                  </Link>
                  {proposal.contents === "documents" && (
                    <>
                      {" "}
                      <Chip className="whitespace-nowrap">{t("proposals.documents.chip")}</Chip>
                    </>
                  )}
                  {line.kind !== "none" && (
                    <span className="block text-text-3" data-line="">
                      <ProposalLineText
                        line={line}
                        origin={proposal.origin}
                        viewerId={props.userId}
                        model={props.model}
                        title={isRedacted(proposal, "title") ? undefined : proposal.title}
                      />
                      {line.kind === "changesRequested" && (
                        <>
                          {" · "}
                          <When at={line.at} />
                        </>
                      )}
                    </span>
                  )}
                  {expert && (
                    <span className="block font-mono text-text-muted text-xs">
                      {proposal.ref} · {shortCommit(proposal.head)}
                    </span>
                  )}
                </td>
                <td className={cn(CELL, "whitespace-nowrap")}>
                  {proposal.createdBy.id === props.userId
                    ? t("proposals.list.you")
                    : userName(proposal.createdBy)}
                </td>
                {departmentsColumn && <td className={CELL}>{departments.join(", ")}</td>}
                <td className={cn(CELL, "whitespace-nowrap")}>{t(originLabel(proposal))}</td>
                {expert && (
                  <td className={cn(CELL, "whitespace-nowrap")}>
                    <span className="font-mono text-xs">{proposal.target}</span>
                  </td>
                )}
                <td className={cn(CELL, "whitespace-nowrap")}>
                  <time
                    dateTime={proposal.updatedAt}
                    title={fullTime(new Date(proposal.updatedAt), props.locale)}
                  >
                    {updated.key === "date" ? updated.date : t(updated.key, updated)}
                  </time>
                </td>
                <td className={CELL}>
                  <CommentCount count={proposal.commentCount} />
                </td>
                <td className={cn(CELL, "pr-4")}>
                  <span className="flex flex-wrap justify-end gap-1.5">
                    <Chip
                      tone={chip.tone}
                      className={cn("whitespace-nowrap", chip.strong && "font-semibold")}
                    >
                      {t(chip.label)}
                    </Chip>
                    {proposal.status === "open" && proposal.stale && (
                      <Chip className="whitespace-nowrap">{t("proposals.chip.stale")}</Chip>
                    )}
                    {proposal.status === "open" && proposal.conflict === true && (
                      <Chip className="whitespace-nowrap">
                        {t("proposals.review.conflictChip")}
                      </Chip>
                    )}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The `accent` dot of an unread row (`ProposalListItem.unread`), named "ungelesen". */
function UnreadDot() {
  const { t } = useTranslation();
  const label = t("proposals.list.unread");
  return (
    <span title={label} className="text-accent" data-unread="">
      <span aria-hidden="true">●</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}

function CommentCount({ count }: { readonly count: number }) {
  const { t } = useTranslation();
  const label = t("proposals.list.comments", { count });
  return (
    <span
      title={label}
      className={cn(
        "inline-flex items-center gap-1 text-xs",
        count === 0 ? "text-text-muted" : "text-text-2",
      )}
    >
      <MessageSquareIcon aria-hidden="true" className="size-3.5" strokeWidth={1.8} />
      <span aria-hidden="true">{count}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
