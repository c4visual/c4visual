/**
 * „Kommentare“ (`/r/$ref/e/comments`, ADR-0044), a tab of „Architektur“ for Experts and admins:
 * every comment on `main`'s processes as one table, joined with `main`'s model by
 * `@c4visual/views` (`deriveProcessCommentOverview`): process, step, kind, state, text, author,
 * date, department, stages and „Prozess seither geändert“ (or „entfernt“/„archiviert“), the
 * filters in the URL (`comments-search.ts`), the counts per process and per stage of the shown
 * rows, a link to each comment's place (a removed process has none: its row offers the state
 * and the delete the answer allows, #425), and the download of exactly the shown rows
 * (`TableExportMenu`: CSV with `tableCsv`'s formula guard, or `.xlsx`). Comments belong to
 * `main`: on another ref the page reads `main` all the same and says so.
 */

import {
  PROCESS_COMMENT_KINDS,
  PROCESS_COMMENT_STATES,
  type ProcessComment,
} from "@c4visual/api-contract";
import {
  type CompanyModel,
  isElementKey,
  type OrgKey,
  type ProcessKey,
  type StageKey,
  type ValueStreamKey,
} from "@c4visual/model";
import {
  deriveProcessCommentOverview,
  filterProcessComments,
  PROCESS_COMMENT_COLUMNS,
  type ProcessCommentOverview,
  type ProcessCommentRow,
  processCommentAuthors,
  processCommentChangeLabel,
  processCommentCounts,
  processCommentLabels,
} from "@c4visual/views";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { Button } from "../../components/ui/button";
import { useSession } from "../../lib/api";
import { useAreas } from "../../lib/areas";
import { ArchitectureTabs } from "../catalog/architecture-tabs";
import { TableExportMenu } from "../export/export-menu";
import { CELL, FIRST, HEAD, LAST, labelTexts, MIDDLE } from "../kpis/kpi-table";
import { type ActiveFilter, FilterMenu } from "../landscape/filter-menu";
import { localIsoDate } from "../portfolio/today";
import { FilterSelect } from "../proposals/proposal-list-page";
import { useCompiled } from "../views/compiled";
import { dslPath, nameOf, usePlainT } from "../views/text";
import { Chip, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import { COMMENT_SELECT } from "./comment-entry";
import {
  COMMENTS_REF,
  commentWriteProblem,
  processCommentsQuery,
  useCommentWrites,
} from "./comments-data";
import { type CommentsSearch, commentsFilter, commentsSearch } from "./comments-search";

/** Whether the session may see the overview: Experts and admins. */
const STAGES_AT = PROCESS_COMMENT_COLUMNS.indexOf("stages");

export function seesCommentOverview(role: string | null | undefined): boolean {
  return role === "expert" || role === "admin";
}

export function CommentsPage(props: {
  readonly currentRef: string;
  readonly search: CommentsSearch;
  readonly onSearchChange: (search: CommentsSearch) => void;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const headingId = useId();
  const session = useSession().data;
  const allowed = seesCommentOverview(session?.role);
  const { currentRef, onSearchChange } = props;
  const hasStreams = useAreas(COMMENTS_REF).isOn("valueStreams");
  // Without its field nobody could undo what an old link filters.
  const search = hasStreams
    ? props.search
    : { ...props.search, valueStream: undefined, stage: undefined };
  const compiled = useCompiled(COMMENTS_REF);
  const comments = useQuery({ ...processCommentsQuery(), enabled: allowed });
  const model = compiled.data?.model;
  const overview = useMemo(
    () =>
      model === undefined || comments.data === undefined
        ? undefined
        : // The viewer's local day, as the threads show their times (#425).
          deriveProcessCommentOverview(model, comments.data.comments, (createdAt) =>
            localIsoDate(new Date(createdAt)),
          ),
    [model, comments.data],
  );
  const shown = useMemo(
    () =>
      overview === undefined ? [] : filterProcessComments(overview.rows, commentsFilter(search)),
    [overview, search],
  );
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const set = (change: Partial<CommentsSearch>) =>
    onSearchChange(commentsSearch({ ...search, ...change }));

  let body: ReactNode = null;
  if (overview !== undefined && model !== undefined) {
    if (overview.rows.length === 0) {
      body = <PanelMessage>{t("explore.comments.page.empty")}</PanelMessage>;
    } else if (shown.length === 0) {
      body = (
        <PanelMessage
          action={<Button onClick={() => onSearchChange({})}>{t("explore.filters.reset")}</Button>}
        >
          <span role="status">{t("explore.comments.page.emptyFiltered")}</span>
        </PanelMessage>
      );
    } else {
      body = (
        <CommentTable
          overview={overview}
          rows={shown}
          model={model}
          comments={comments.data?.comments ?? []}
        />
      );
    }
  }

  return (
    <>
      <PageHeader
        eyebrow={t("nav.architecture")}
        title={t("explore.comments.page.title")}
        subtitle={t("explore.comments.page.subtitle")}
        actions={
          allowed && (
            <TableExportMenu
              compiled={compiled.data}
              currentRef={COMMENTS_REF}
              title={t("explore.comments.page.title")}
              fileName={t("explore.comments.page.fileName")}
              rows={
                overview === undefined
                  ? undefined
                  : labelTexts(
                      pt,
                      processCommentLabels(overview, shown).map((cells) =>
                        cells.filter((_, at) => hasStreams || at !== STAGES_AT),
                      ),
                    )
              }
              disabled={shown.length === 0}
            />
          )
        }
      />
      <div className="flex flex-col gap-4">
        <ArchitectureTabs currentRef={currentRef} active="comments" />
        {!allowed ? (
          <div className="rounded-xl border border-border bg-surface">
            <PanelMessage>{t("explore.comments.page.forExperts")}</PanelMessage>
          </div>
        ) : (
          <>
            {currentRef !== COMMENTS_REF && (
              <p className="m-0 text-[13px] text-text-3">{t("explore.comments.page.onlyMain")}</p>
            )}
            <StateMessage
              loading={compiled.isPending || comments.isPending}
              error={compiled.error ?? comments.error}
              step="model"
              currentRef={COMMENTS_REF}
            />
            {overview !== undefined && model !== undefined && (
              <>
                <section
                  aria-labelledby={headingId}
                  className="min-w-0 rounded-xl border border-border bg-surface"
                >
                  <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
                    <h2 id={headingId} className="font-semibold text-base">
                      {t("explore.comments.page.title")}
                    </h2>
                    <span className="text-[13px] text-text-3" data-count={shown.length}>
                      {shown.length === overview.rows.length
                        ? t("explore.comments.page.count", { count: overview.rows.length })
                        : t("explore.comments.page.countOf", {
                            shown: shown.length,
                            count: overview.rows.length,
                          })}
                    </span>
                  </div>
                  {overview.rows.length > 0 && (
                    <CommentFilters
                      overview={overview}
                      model={model}
                      search={search}
                      collator={collator}
                      onChange={set}
                      onReset={() => onSearchChange({})}
                    />
                  )}
                  {body}
                </section>
                {shown.length > 0 && <CommentCounts rows={shown} model={model} />}
              </>
            )}
          </>
        )}
      </div>
    </>
  );
}

function CommentTable(props: {
  readonly overview: ProcessCommentOverview;
  readonly rows: readonly ProcessCommentRow[];
  readonly model: CompanyModel;
  /** The answer the rows were derived from: what the caller may do with each comment. */
  readonly comments: readonly ProcessComment[];
}) {
  const { t } = useTranslation();
  const hasStreams = useAreas(COMMENTS_REF).isOn("valueStreams");
  const pt = usePlainT();
  const byId = useMemo(
    () => new Map(props.comments.map((comment) => [comment.id, comment])),
    [props.comments],
  );
  const { refs } = props.overview;
  const label = (key: string) =>
    refs[key] === undefined ? dslPath(key as ProcessKey) : nameOf(props.model, key as ProcessKey);
  return (
    <div className="relative overflow-x-auto overflow-y-hidden">
      <table
        className="w-full border-collapse text-[13px]"
        aria-label={t("explore.comments.page.title")}
      >
        <thead>
          <tr className="border-border border-b">
            {PROCESS_COMMENT_COLUMNS.filter((column) => hasStreams || column !== "stages").map(
              (column, index) => (
                <th key={column} scope="col" className={`${HEAD} ${index === 0 ? FIRST : MIDDLE}`}>
                  {t(`views.table.processComments.column.${column}`)}
                </th>
              ),
            )}
            <th scope="col" className={`${HEAD} ${LAST}`}>
              <span className="sr-only">{t("explore.comments.page.open")}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((row) => {
            const change = processCommentChangeLabel(row);
            return (
              <tr
                key={row.id}
                className="border-border border-b last:border-b-0"
                data-comment-row={row.id}
              >
                <td className={`${CELL} ${FIRST} font-semibold`}>{label(row.process)}</td>
                <td className={`${CELL} ${MIDDLE}`}>{row.stepName ?? row.step ?? ""}</td>
                <td className={`${CELL} ${MIDDLE}`}>
                  <Chip>
                    {t(
                      `views.table.processComments.kind.${row.kind}` as "views.table.processComments.kind.note",
                    )}
                  </Chip>
                </td>
                <td className={`${CELL} ${MIDDLE}`}>
                  {t(
                    `views.table.processComments.state.${row.state}` as "views.table.processComments.state.open",
                  )}
                </td>
                <td className={`${CELL} ${MIDDLE} max-w-[360px] whitespace-pre-line break-words`}>
                  {row.body}
                </td>
                <td className={`${CELL} ${MIDDLE}`}>
                  {row.authorName ?? t("explore.comments.unknownUser")}
                </td>
                <td className={`${CELL} ${MIDDLE} whitespace-nowrap`}>{row.day}</td>
                <td className={`${CELL} ${MIDDLE}`}>
                  {row.department === undefined ? "" : nameOf(props.model, row.department)}
                </td>
                {hasStreams && (
                  <td className={`${CELL} ${MIDDLE}`}>
                    {row.stages.map((stage) => label(stage)).join(", ")}
                  </td>
                )}
                <td className={`${CELL} ${MIDDLE}`}>
                  {"text" in change ? change.text : <Chip tone="warning">{pt(change.key)}</Chip>}
                </td>
                <td className={`${CELL} ${MIDDLE}`}>{row.replies}</td>
                <td className={`${CELL} ${LAST}`}>
                  {row.status === "removed" ? (
                    <RemovedProcessActions comment={byId.get(row.id)} />
                  ) : (
                    <Link
                      to="/r/$ref/process/$id"
                      params={{ ref: COMMENTS_REF, id: dslPath(row.process) }}
                      className="text-accent underline hover:text-accent-hover"
                    >
                      {t("explore.comments.page.open")}
                    </Link>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * The actions of a comment on a removed process, whose page no longer opens (#425): its state
 * and its delete, as far as the answer allows them (`canResolve`, `canDelete`).
 */
function RemovedProcessActions(props: { readonly comment: ProcessComment | undefined }) {
  const { t } = useTranslation();
  const id = useId();
  const writes = useCommentWrites();
  const { comment } = props;
  if (comment === undefined || (!comment.canResolve && !comment.canDelete)) return null;
  const clear = () => {
    writes.setState.reset();
    writes.remove.reset();
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      {comment.canResolve && (
        <>
          <label htmlFor={`${id}-state`} className="sr-only">
            {t("explore.comments.stateLabel")}
          </label>
          <select
            id={`${id}-state`}
            value={comment.state}
            disabled={writes.setState.isPending}
            onChange={(event) => {
              const value = event.currentTarget.value;
              const state = PROCESS_COMMENT_STATES.find((entry) => entry === value);
              if (state === undefined) return;
              clear();
              writes.setState.mutate({ id: comment.id, state });
            }}
            className={COMMENT_SELECT}
          >
            {PROCESS_COMMENT_STATES.map((state) => (
              <option key={state} value={state}>
                {t(`views.table.processComments.state.${state}`)}
              </option>
            ))}
          </select>
        </>
      )}
      {comment.canDelete && (
        <Button
          type="button"
          className="min-h-9"
          disabled={writes.remove.isPending}
          onClick={() => {
            clear();
            writes.remove.mutate({ id: comment.id });
          }}
        >
          {t("explore.comments.delete")}
        </Button>
      )}
      {(writes.setState.isError || writes.remove.isError) && (
        <span role="alert" className="text-error-text">
          {t(commentWriteProblem(writes))}
        </span>
      )}
    </div>
  );
}

/** „Je Prozess“ and „Je Abschnitt“: the shown comments counted, all and open. */
function CommentCounts(props: {
  readonly rows: readonly ProcessCommentRow[];
  readonly model: CompanyModel;
}) {
  const { t } = useTranslation();
  const hasStreams = useAreas(COMMENTS_REF).isOn("valueStreams");
  const counts = useMemo(() => processCommentCounts(props.rows), [props.rows]);
  const name = (key: ProcessKey | StageKey) =>
    props.model.elements[key] === undefined ? dslPath(key) : nameOf(props.model, key);
  const list = (
    title: string,
    entries: readonly { readonly key: ProcessKey | StageKey; total: number; open: number }[],
    kind: string,
  ) => (
    <section
      aria-label={title}
      className="min-w-[260px] flex-1 rounded-xl border border-border bg-surface"
      data-counts={kind}
    >
      <h2 className="border-border border-b px-4 py-3 font-semibold text-base">{title}</h2>
      {entries.length === 0 ? (
        <PanelMessage>–</PanelMessage>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {entries.map((entry) => (
            <li
              key={entry.key}
              className="flex items-center justify-between gap-3 border-border border-b px-4 py-2 text-[13px] last:border-b-0"
            >
              <span>{name(entry.key)}</span>
              <span className="text-text-3">
                {t("explore.comments.page.openOf", { open: entry.open, total: entry.total })}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
  return (
    <div className="flex flex-wrap gap-4">
      {list(t("explore.comments.page.byProcess"), counts.processes, "process")}
      {hasStreams && list(t("explore.comments.page.byStage"), counts.stages, "stage")}
    </div>
  );
}

function CommentFilters(props: {
  readonly overview: ProcessCommentOverview;
  readonly model: CompanyModel;
  readonly search: CommentsSearch;
  readonly collator: Intl.Collator;
  readonly onChange: (change: Partial<CommentsSearch>) => void;
  readonly onReset: () => void;
}) {
  const { t } = useTranslation();
  const hasStreams = useAreas(COMMENTS_REF).isOn("valueStreams");
  const { overview, model, search, collator, onChange } = props;
  const fromId = useId();
  const toId = useId();
  const options = useMemo(() => {
    const named = <K extends string>(keys: Iterable<K>) =>
      [...new Set(keys)]
        .map((key) => ({
          value: key,
          label:
            model.elements[key as ProcessKey] === undefined
              ? dslPath(key as ProcessKey)
              : nameOf(model, key as ProcessKey),
        }))
        .sort((a, b) => collator.compare(a.label, b.label) || (a.value < b.value ? -1 : 1));
    const { rows } = overview;
    return {
      valueStreams: named(rows.flatMap((row) => row.valueStreams)),
      stages: named(rows.flatMap((row) => row.stages)),
      departments: named(rows.flatMap((row) => row.department ?? [])),
      processes: named(rows.map((row) => row.process)),
      authors: processCommentAuthors(rows, collator.compare).map((author) => ({
        value: author.id,
        label: author.name ?? t("explore.comments.unknownUser"),
      })),
    };
  }, [overview, model, collator, t]);
  const active: ActiveFilter[] = [];
  const keyed = [
    ["valueStream", "explore.comments.page.filter.valueStream.label"],
    ["stage", "explore.comments.page.filter.stage.label"],
    ["department", "explore.filters.department.label"],
    ["process", "explore.comments.page.filter.process.label"],
  ] as const;
  for (const [id, labelKey] of keyed) {
    const value = search[id];
    if (value === undefined) continue;
    active.push({
      id,
      label: t(labelKey),
      value: model.elements[value] === undefined ? dslPath(value) : nameOf(model, value),
      onRemove: () => onChange({ [id]: undefined }),
    });
  }
  if (search.kind !== undefined)
    active.push({
      id: "kind",
      label: t("explore.comments.page.filter.kind.label"),
      value: t(`views.table.processComments.kind.${search.kind}`),
      onRemove: () => onChange({ kind: undefined }),
    });
  if (search.state !== undefined)
    active.push({
      id: "state",
      label: t("explore.comments.page.filter.state.label"),
      value: t(`views.table.processComments.state.${search.state}`),
      onRemove: () => onChange({ state: undefined }),
    });
  if (search.author !== undefined)
    active.push({
      id: "author",
      label: t("explore.comments.page.filter.author.label"),
      value: options.authors.find((author) => author.value === search.author)?.label ?? "",
      onRemove: () => onChange({ author: undefined }),
    });
  for (const id of ["from", "to"] as const) {
    const value = search[id];
    if (value !== undefined)
      active.push({
        id,
        label: t(`explore.comments.page.filter.${id}`),
        value,
        onRemove: () => onChange({ [id]: undefined }),
      });
  }
  if (search.changed === true)
    active.push({
      id: "changed",
      label: t("explore.comments.page.filter.changed"),
      onRemove: () => onChange({ changed: undefined }),
    });

  const keyParse =
    <K extends string>(namespace: "valueStream" | "stage" | "org" | "process") =>
    (value: string): K | undefined =>
      isElementKey(value, namespace) ? (value as K) : undefined;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-border border-b px-4 py-3">
      <FilterMenu active={active} onReset={props.onReset}>
        {hasStreams && (
          <>
            <FilterSelect<ValueStreamKey>
              stacked
              label={t("explore.comments.page.filter.valueStream.label")}
              value={search.valueStream}
              allLabel={t("explore.comments.page.filter.valueStream.all")}
              options={options.valueStreams}
              parse={keyParse<ValueStreamKey>("valueStream")}
              onChange={(valueStream) => onChange({ valueStream })}
            />
            <FilterSelect<StageKey>
              stacked
              label={t("explore.comments.page.filter.stage.label")}
              value={search.stage}
              allLabel={t("explore.comments.page.filter.stage.all")}
              options={options.stages}
              parse={keyParse<StageKey>("stage")}
              onChange={(stage) => onChange({ stage })}
            />
          </>
        )}
        <FilterSelect<OrgKey>
          stacked
          label={t("explore.filters.department.label")}
          value={search.department}
          allLabel={t("explore.filters.department.all")}
          options={options.departments}
          parse={keyParse<OrgKey>("org")}
          onChange={(department) => onChange({ department })}
        />
        <FilterSelect<ProcessKey>
          stacked
          label={t("explore.comments.page.filter.process.label")}
          value={search.process}
          allLabel={t("explore.comments.page.filter.process.all")}
          options={options.processes}
          parse={keyParse<ProcessKey>("process")}
          onChange={(process) => onChange({ process })}
        />
        <FilterSelect<(typeof PROCESS_COMMENT_KINDS)[number]>
          stacked
          label={t("explore.comments.page.filter.kind.label")}
          value={search.kind}
          allLabel={t("explore.comments.page.filter.kind.all")}
          options={PROCESS_COMMENT_KINDS.map((kind) => ({
            value: kind,
            label: t(`views.table.processComments.kind.${kind}`),
          }))}
          parse={(value) => PROCESS_COMMENT_KINDS.find((kind) => kind === value)}
          onChange={(kind) => onChange({ kind })}
        />
        <FilterSelect<(typeof PROCESS_COMMENT_STATES)[number]>
          stacked
          label={t("explore.comments.page.filter.state.label")}
          value={search.state}
          allLabel={t("explore.comments.page.filter.state.all")}
          options={PROCESS_COMMENT_STATES.map((state) => ({
            value: state,
            label: t(`views.table.processComments.state.${state}`),
          }))}
          parse={(value) => PROCESS_COMMENT_STATES.find((state) => state === value)}
          onChange={(state) => onChange({ state })}
        />
        <FilterSelect<string>
          stacked
          label={t("explore.comments.page.filter.author.label")}
          value={search.author}
          allLabel={t("explore.comments.page.filter.author.all")}
          options={options.authors}
          parse={(value) => value}
          onChange={(author) => onChange({ author })}
        />
        {(["from", "to"] as const).map((id) => (
          <span key={id} className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={id === "from" ? fromId : toId} className="text-[13px] text-text-3">
              {t(`explore.comments.page.filter.${id}`)}
            </label>
            <input
              id={id === "from" ? fromId : toId}
              type="date"
              value={search[id] ?? ""}
              onChange={(event) => {
                const value = event.currentTarget.value;
                onChange({ [id]: value === "" ? undefined : value });
              }}
              className="min-h-10 rounded-lg border border-border-input bg-surface px-2.5 text-sm text-text"
            />
          </span>
        ))}
        <label className="flex min-h-10 items-center gap-2 text-[13px]">
          <input
            type="checkbox"
            checked={search.changed === true}
            onChange={(event) =>
              onChange({ changed: event.currentTarget.checked ? true : undefined })
            }
          />
          {t("explore.comments.page.filter.changed")}
        </label>
      </FilterMenu>
    </div>
  );
}
