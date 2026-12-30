/**
 * „Betroffene Dokumente“ (`/r/$ref/instructions/changes`, #574): which documents a change touches, why, and which are ready, for
 * the comparison of the version shown. A help for the project team: nothing here is a finding.
 */
import { refKind } from "@c4visual/api-contract";
import { DOCUMENT_KINDS, isElementKey, type OrgKey } from "@c4visual/model";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Fragment, type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { PageHeader } from "../../components/shell/page-header";
import { useNarrowNavigation } from "../../components/shell/use-narrow-navigation";
import { Button } from "../../components/ui/button";
import { useContentLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { DEFAULT_REF, refDisplayName } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { Note } from "../editor/note";
import { TableExportMenu } from "../export/export-menu";
import { reviewStatusText } from "../process-journey/review-status";
import { FilterSelect } from "../proposals/proposal-list-page";
import { proposalQuery } from "../proposals/queries";
import { useRefCompare } from "../scenarios/change-overlay";
import { ComparePicker, comparisonProblem } from "../scenarios/comparison-panel";
import { type Comparison, FORK_CHOICE, scenarioSlug } from "../scenarios/scenarios";
import { TestCasesLink } from "../test-cases/test-cases-link";
import { type Compiled, useCompiled } from "../views/compiled";
import { dslPath, enumLabel, findElement, nameOf, usePlainT } from "../views/text";
import { Chip, type ChipTone, PanelMessage } from "../views/ui/panel";
import { StateMessage } from "../views/view-frame";
import {
  AFFECTED_COLUMNS,
  type AffectedDocumentsSearch,
  type AffectedRow,
  affectedComparison,
  affectedCsvRows,
  affectedRows,
  countText,
  departmentFilter,
  filterRows,
  ROW_STATES,
  type RowState,
  stateHelp,
  stateText,
  testCasesText,
  untestedStepsText,
} from "./affected-documents";
import { AiReviseLink } from "./ai-draft-links";
import { CompareDialog } from "./compare-dialog";
import { UnsureNote } from "./document-standing";
import { affectedDocumentsQuery, documentTextQuery } from "./queries";

const HEAD = "py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-top hyphens-auto [overflow-wrap:anywhere]";
/** Column paddings: 12px between columns, the panel's 16px at both ends. */
const FIRST = "pr-1.5 pl-4";
const MIDDLE = "px-1.5";
const LAST = "pr-4 pl-1.5";
const paddingOf = (index: number, count: number) =>
  index === 0 ? FIRST : index === count - 1 ? LAST : MIDDLE;

/** The shares of the columns, in percent: the longest state and kind stay on one line at 1440 px. */
const WIDTHS: Readonly<Record<(typeof AFFECTED_COLUMNS)[number], number>> = {
  document: 17,
  state: 14.5,
  reason: 23.5,
  place: 12,
  step: 11,
  department: 10,
  kind: 12,
};

/** On a narrow screen the state and the reason stand below the document's name, so they are read without scrolling sideways. */
const NARROW_WIDTHS = { document: 44, place: 17, step: 15, department: 12, kind: 12 } as const;
const NARROW_COLUMNS = AFFECTED_COLUMNS.filter((column) => column in NARROW_WIDTHS);

/** Reasons shown of one document until somebody asks for the rest. */
const REASONS_SHOWN = 4;

const TONES: Readonly<Record<RowState, ChipTone>> = {
  missing: "warning",
  "not-revised": "warning",
  "step-changed": "warning",
  waiting: "accent",
  "taken-over": "neutral",
  elsewhere: "neutral",
  ready: "ok",
};

interface PageProps {
  readonly currentRef: string;
  readonly search: AffectedDocumentsSearch;
  readonly onSearch: (
    change: AffectedDocumentsSearch & { readonly compare?: string | undefined },
  ) => void;
}

export function AffectedDocumentsPage({ currentRef, search, onSearch }: PageProps) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const { audience } = useAudience();
  const compare = useRefCompare();
  const compiled = useCompiled(currentRef);
  const model = compiled.data?.model;
  const proposal = useProposalTarget(currentRef);
  const { target } = proposal;
  const comparison = affectedComparison(currentRef, compare, target);
  const list = useQuery({
    ...affectedDocumentsQuery(comparison?.base ?? "main", currentRef, comparison?.mode ?? "fork"),
    enabled: comparison !== undefined,
  });
  const collator = useMemo(
    () => new Intl.Collator(i18n.language, { numeric: true }),
    [i18n.language],
  );
  const base = comparison === undefined ? "" : refDisplayName(comparison.base);
  const answer = list.data;
  const rows = useMemo(
    () =>
      answer === undefined || model === undefined
        ? undefined
        : affectedRows(pt, answer, model, base, collator.compare),
    [pt, answer, model, base, collator],
  );
  const shown = useMemo(
    () => (rows === undefined || model === undefined ? [] : filterRows(rows, model, search)),
    [rows, model, search],
  );
  const title = t("documents.affected.title");
  return (
    <>
      <PageHeader
        eyebrow={t("nav.instructions")}
        title={title}
        subtitle={t("documents.affected.subtitle")}
        actions={
          <TableExportMenu
            compiled={compiled.data}
            currentRef={currentRef}
            title={title}
            fileName={t("documents.affected.fileName")}
            rows={model === undefined ? undefined : affectedCsvRows(pt, shown)}
            disabled={shown.length === 0}
          />
        }
      />
      <StateMessage
        loading={compiled.isPending}
        error={compiled.error}
        step="model"
        currentRef={currentRef}
      />
      {compiled.data !== undefined && (
        <div className="flex flex-col gap-4">
          {comparison === undefined && proposal.state !== "ready" ? null : target !== undefined &&
            comparison?.mode === "fork" ? (
            <p className="m-0 text-[13px] text-text-muted">
              {t("documents.affected.comparedProposal", { base })}
            </p>
          ) : (
            <div className="w-full max-w-[360px]">
              <ComparePicker
                currentRef={currentRef}
                comparison={comparison}
                answer={
                  answer === undefined ? undefined : { ...answer, head: { commit: answer.commit } }
                }
                expert={audience === "expert"}
                onPick={(choice) =>
                  onSearch({ compare: choice === FORK_CHOICE ? undefined : choice })
                }
              />
            </div>
          )}
          {comparison === undefined && proposal.state !== "ready" ? (
            <Panel title={title}>
              <p
                role={proposal.state === "failed" ? "alert" : "status"}
                className="px-[18px] py-6 text-sm text-text-3"
              >
                {t(
                  proposal.state === "failed"
                    ? "documents.affected.failed"
                    : "documents.affected.loading",
                )}
              </p>
            </Panel>
          ) : comparison === undefined ? (
            <Panel title={title}>
              <PanelMessage>{t("documents.affected.ask")}</PanelMessage>
            </Panel>
          ) : answer === undefined || rows === undefined ? (
            <Panel title={title}>
              <p
                role={list.isError ? "alert" : "status"}
                className="px-[18px] py-6 text-sm text-text-3"
              >
                {list.isError
                  ? comparisonProblem(t, comparison, currentRef, list.error)
                  : t("documents.affected.loading")}
              </p>
            </Panel>
          ) : (
            <>
              {list.isError && (
                <Note
                  action={
                    <Button disabled={list.isFetching} onClick={() => void list.refetch()}>
                      {t("edit.panel.retry")}
                    </Button>
                  }
                >
                  <b className="text-text">{t("documents.affected.outdated.label")}</b>{" "}
                  {t("documents.affected.outdated.text")}
                </Note>
              )}
              <UnsureNote count={answer.unsure ?? 0} />
              <Documents
                rows={rows}
                shown={shown}
                from={answer.from}
                compiled={compiled.data}
                currentRef={currentRef}
                comparison={comparison}
                search={search}
                onSearch={onSearch}
                collator={collator}
              />
              <Processes
                processes={answer.processes.filter(({ department }) =>
                  departmentFilter(compiled.data.model, search.department)(department),
                )}
                compiled={compiled.data}
                currentRef={currentRef}
              />
            </>
          )}
        </div>
      )}
    </>
  );
}

/** The branch an open proposal is for, when the version shown is one, and whether that is still to be read or could not be. */
function useProposalTarget(currentRef: string): {
  readonly target: string | undefined;
  readonly state: "ready" | "loading" | "failed";
} {
  const refs = useRefs();
  const number = refs.data?.refs.find(({ name }) => name === currentRef)?.proposal?.number;
  const proposal = useQuery({ ...proposalQuery(number ?? 0), enabled: number !== undefined });
  const target = proposal.data?.target;
  if (refKind(currentRef) !== "proposal" || target !== undefined) return { target, state: "ready" };
  if (refs.isError || proposal.isError) return { target, state: "failed" };
  // A pushed branch nobody has registered has no proposal: then it is compared as any other version.
  return { target, state: refs.isPending || number !== undefined ? "loading" : "ready" };
}

function Panel(props: {
  readonly title: string;
  readonly note?: ReactNode;
  readonly children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-xl border border-border bg-surface">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-border border-b px-4 py-3">
        <h2 id={id} className="m-0 font-semibold text-base">
          {props.title}
        </h2>
        {props.note}
      </div>
      {props.children}
    </section>
  );
}

function Documents(props: {
  readonly rows: readonly AffectedRow[];
  readonly shown: readonly AffectedRow[];
  /** The older version, where a removed document can still be read. */
  readonly from: string;
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly comparison: Comparison;
  readonly search: AffectedDocumentsSearch;
  readonly onSearch: PageProps["onSearch"];
  readonly collator: Intl.Collator;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const { rows, shown, search, onSearch, currentRef, collator } = props;
  const { model } = props.compiled;
  const [compared, setCompared] = useState<AffectedRow>();
  const narrow = useNarrowNavigation();
  const columns = narrow ? NARROW_COLUMNS : AFFECTED_COLUMNS;
  const widths: Partial<typeof WIDTHS> = narrow ? NARROW_WIDTHS : WIDTHS;
  const departments = useMemo(() => {
    const names = new Map(
      rows.flatMap(({ department, departmentName }) =>
        department === undefined ? [] : [[department, departmentName] as const],
      ),
    );
    if (search.department !== undefined && !names.has(search.department))
      names.set(search.department, nameOf(model, search.department));
    return [...names]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => collator.compare(a.label, b.label));
  }, [rows, search.department, model, collator]);
  const title = t("documents.affected.title");
  return (
    <Panel
      title={title}
      note={
        <span role="status" className="text-[13px] text-text-3" data-count={shown.length}>
          {countText(pt, shown)}
        </span>
      }
    >
      {(rows.length > 0 || search.department !== undefined || search.kind !== undefined) && (
        <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
          <FilterSelect<OrgKey>
            label={t("explore.filters.department.label")}
            value={search.department}
            allLabel={t("explore.filters.department.all")}
            options={departments}
            parse={(value) => (isElementKey(value, "org") ? value : undefined)}
            onChange={(department) => onSearch({ department })}
          />
          <FilterSelect
            label={t("documents.affected.column.kind")}
            value={search.kind}
            allLabel={t("documents.affected.kindAll")}
            options={DOCUMENT_KINDS.map((value) => ({
              value,
              label: enumLabel(pt, "documentKind", value),
            }))}
            parse={(value) => DOCUMENT_KINDS.find((kind) => kind === value)}
            onChange={(kind) => onSearch({ kind })}
          />
        </div>
      )}
      {rows.length === 0 ? (
        <PanelMessage>{t("documents.affected.empty")}</PanelMessage>
      ) : shown.length === 0 ? (
        <PanelMessage
          action={
            <Button onClick={() => onSearch({ department: undefined, kind: undefined })}>
              {t("explore.filters.reset")}
            </Button>
          }
        >
          {t("documents.affected.emptyFiltered")}
        </PanelMessage>
      ) : (
        <div className="relative overflow-x-auto overflow-y-hidden">
          <table
            aria-label={title}
            className={cn(
              "w-full table-fixed border-collapse text-[13px]",
              narrow ? "min-w-[780px]" : "min-w-[1120px]",
            )}
          >
            <colgroup>
              {columns.map((column) => (
                <col key={column} style={{ width: `${widths[column]}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr className="border-border border-b">
                {columns.map((column, index) => (
                  <th
                    key={column}
                    scope="col"
                    className={cn(HEAD, paddingOf(index, columns.length))}
                  >
                    {t(`documents.affected.column.${column}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <DocumentRow
                  key={row.key}
                  row={row}
                  narrow={narrow}
                  from={props.from}
                  compiled={props.compiled}
                  currentRef={currentRef}
                  onCompare={
                    row.baseDocument !== undefined &&
                    row.state !== undefined &&
                    props.comparison.base === DEFAULT_REF &&
                    scenarioSlug(currentRef) !== undefined
                      ? () => setCompared(row)
                      : undefined
                  }
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Legend rows={shown} />
      {compared?.document !== undefined && compared.baseDocument !== undefined && (
        <CompareTexts
          currentRef={currentRef}
          document={compared.document.document}
          mainKey={compared.baseDocument}
          onClose={() => setCompared(undefined)}
        />
      )}
    </Panel>
  );
}

function DocumentRow(props: {
  readonly row: AffectedRow;
  readonly narrow: boolean;
  readonly from: string;
  readonly compiled: Compiled;
  readonly currentRef: string;
  readonly onCompare: (() => void) | undefined;
}) {
  const { t } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const { audience } = useAudience();
  const { row, currentRef } = props;
  const { model } = props.compiled;
  const { document } = row;
  const proposal = document?.proposal ?? null;
  const state =
    row.state === undefined ? (
      <span className="text-text-muted">–</span>
    ) : (
      <span className="flex flex-col items-start gap-1">
        <Chip tone={TONES[row.state]}>{stateText(pt, row)}</Chip>
        {proposal !== null && (
          <Link
            to="/r/$ref/review/proposals/$number"
            params={{ ref: currentRef, number: String(proposal) }}
          >
            {t("documents.standing.proposal", { number: proposal })}
          </Link>
        )}
      </span>
    );
  const reasons = (
    <>
      <Reasons reasons={row.reasons} />
      {props.onCompare !== undefined && (
        <button
          type="button"
          aria-label={t("documents.affected.compareTextsOf", { name: row.name })}
          onClick={props.onCompare}
          className="mt-1 cursor-pointer border-0 bg-transparent p-0 text-accent underline hover:text-accent-hover"
        >
          {t("documents.affected.compareTexts")}
        </button>
      )}
    </>
  );
  return (
    <tr
      data-affected={row.key}
      data-state={row.state ?? "removed"}
      className="border-border border-b last:border-b-0"
    >
      <td className={cn(CELL, FIRST)}>
        {document === undefined ? (
          <span className="text-text-3">{row.name}</span>
        ) : (
          <Link
            to="/r/$ref/e/documents/$key"
            // What was removed can still be read in the version before.
            params={{
              ref: row.state === undefined ? props.from : currentRef,
              key: document.document,
            }}
            search={{ scenario: undefined }}
            lang={content}
            className="font-semibold"
          >
            {row.name}
          </Link>
        )}
        {audience === "expert" && document !== undefined && (
          <span className="block font-mono text-text-muted text-xs">{document.document}</span>
        )}
        {document !== undefined && row.state !== undefined && (
          <AiReviseRow
            currentRef={currentRef}
            compiled={props.compiled}
            document={document.document}
          />
        )}
        {props.narrow && (
          <div className="mt-1.5 flex flex-col items-start gap-1.5">
            {row.state !== undefined && state}
            <div>{reasons}</div>
          </div>
        )}
      </td>
      {!props.narrow && (
        <>
          <td className={cn(CELL, MIDDLE)}>{state}</td>
          <td className={cn(CELL, MIDDLE)}>{reasons}</td>
        </>
      )}
      <td className={cn(CELL, MIDDLE)}>
        {row.process === undefined ? (
          <span lang={content}>{row.places.join(", ")}</span>
        ) : (
          <Link
            to="/r/$ref/process/$id"
            params={{ ref: currentRef, id: dslPath(row.process.process) }}
            lang={content}
          >
            {row.process.name}
          </Link>
        )}
      </td>
      <td className={cn(CELL, MIDDLE)} lang={content}>
        {row.steps.join(", ")}
      </td>
      <td className={cn(CELL, MIDDLE)} lang={content}>
        {row.departmentName}
      </td>
      <td className={cn(CELL, LAST, "text-text-3")}>
        {row.kind === undefined ? "" : enumLabel(pt, "documentKind", row.kind)}
      </td>
    </tr>
  );
}

/** „Mit KI überarbeiten“ of a row whose document has a text here. */
function AiReviseRow(props: {
  readonly currentRef: string;
  readonly compiled: Compiled;
  readonly document: string;
}) {
  const found = findElement(props.compiled.model, props.document);
  if (found?.kind !== "document") return null;
  return (
    <span className="mt-1 block empty:hidden">
      <AiReviseLink currentRef={props.currentRef} document={found} inline />
    </span>
  );
}

/** The reasons, one below the other; of many the first, until somebody asks for all. */
function Reasons({ reasons }: { readonly reasons: readonly string[] }) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const rest = reasons.length - REASONS_SHOWN;
  // One more line costs no more room than the button.
  const cut = rest > 1;
  const lines = all || !cut ? reasons : reasons.slice(0, REASONS_SHOWN);
  return (
    <>
      <ul className="m-0 flex list-none flex-col gap-1 p-0">
        {lines.map((line, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: two steps of one name may have changed alike
          <li key={index}>{line}</li>
        ))}
      </ul>
      {cut && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(!all)}
          className="mt-1 cursor-pointer border-0 bg-transparent p-0 text-accent underline hover:text-accent-hover"
        >
          {all ? t("documents.affected.less") : t("documents.affected.more", { count: rest })}
        </button>
      )}
    </>
  );
}

/** What each state in the list means, for keyboard and touch as well. */
function Legend({ rows }: { readonly rows: readonly AffectedRow[] }) {
  const pt = usePlainT();
  const states = ROW_STATES.map((state) => ({
    state,
    // As the table calls it: of a system, of a step, or both.
    names: [...new Set(rows.filter((row) => row.state === state).map((row) => stateText(pt, row)))],
  })).filter(({ names }) => names.length > 0);
  if (states.length === 0) return null;
  return (
    <details className="border-border border-t px-4 py-3 text-[13px]">
      <summary className="cursor-pointer font-semibold">{pt("documents.affected.legend")}</summary>
      <dl className="m-0 mt-2.5 grid gap-x-4 gap-y-1.5 md:grid-cols-[max-content_1fr]">
        {states.map(({ state, names }) => (
          <Fragment key={state}>
            <dt className="flex flex-wrap gap-1.5">
              {names.map((name) => (
                <Chip key={name} tone={TONES[state]}>
                  {name}
                </Chip>
              ))}
            </dt>
            <dd className="m-0 mb-1.5 text-text-2 md:mb-0">{stateHelp(pt, state)}</dd>
          </Fragment>
        ))}
      </dl>
    </details>
  );
}

/** The scenario's text beside `main`'s, as the document's own page compares them. */
function CompareTexts(props: {
  readonly currentRef: string;
  readonly document: Parameters<typeof documentTextQuery>[1];
  readonly mainKey: Parameters<typeof documentTextQuery>[1];
  readonly onClose: () => void;
}) {
  const own = useQuery(documentTextQuery(props.currentRef, props.document));
  return (
    <CompareDialog
      mainKey={props.mainKey}
      scenario={scenarioSlug(props.currentRef) ?? ""}
      text={own.data?.text ?? (own.isPending ? undefined : null)}
      pictures={own.data?.pictures ?? []}
      onClose={props.onClose}
    />
  );
}

const PROCESS_COLUMNS = ["process", "department", "change", "tests", "status"] as const;

/** Every process that changed: whether its test cases are ready, and how far the modelling is. */
function Processes(props: {
  readonly processes: readonly Parameters<typeof testCasesText>[1][];
  readonly compiled: Compiled;
  readonly currentRef: string;
}) {
  const { t, i18n } = useTranslation();
  const pt = usePlainT();
  const content = useContentLocale();
  const { model } = props.compiled;
  const processes = useMemo(() => {
    const { compare } = new Intl.Collator(i18n.language, { numeric: true });
    return props.processes.toSorted((a, b) => compare(a.name, b.name));
  }, [props.processes, i18n.language]);
  const rows = useMemo(
    () =>
      processes.map((process) => ({
        process,
        untested: untestedStepsText(pt, props.compiled, process),
      })),
    [processes, pt, props.compiled],
  );
  if (rows.length === 0) return null;
  const title = t("documents.affected.processes.title");
  return (
    <Panel
      title={title}
      note={
        <span className="text-[13px] text-text-3">{t("documents.affected.processes.help")}</span>
      }
    >
      <div className="relative overflow-x-auto overflow-y-hidden">
        <table
          aria-label={title}
          className="w-full min-w-[720px] table-fixed border-collapse text-[13px]"
        >
          <thead>
            <tr className="border-border border-b">
              {PROCESS_COLUMNS.map((column, index) => (
                <th
                  key={column}
                  scope="col"
                  className={cn(HEAD, paddingOf(index, PROCESS_COLUMNS.length))}
                >
                  {column === "department"
                    ? t("documents.affected.column.department")
                    : t(`documents.affected.processes.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(({ process, untested }) => (
              <tr
                key={process.process}
                data-affected-process={process.process}
                className="border-border border-b last:border-b-0"
              >
                <td className={cn(CELL, FIRST)}>
                  <Link
                    to="/r/$ref/process/$id"
                    params={{ ref: props.currentRef, id: dslPath(process.process) }}
                    lang={content}
                    className="font-semibold"
                  >
                    {process.name}
                  </Link>
                </td>
                <td className={cn(CELL, MIDDLE)} lang={content}>
                  {nameOf(model, process.department)}
                </td>
                <td className={cn(CELL, MIDDLE)}>
                  {t(`documents.affected.processes.${process.change}`)}
                </td>
                <td className={cn(CELL, MIDDLE)}>
                  {testCasesText(pt, process)}
                  {untested !== undefined && (
                    <span className="block text-text-muted" data-untested-steps="">
                      {untested}
                    </span>
                  )}
                  <TestCasesLink
                    currentRef={props.currentRef}
                    compiled={props.compiled}
                    process={process.process}
                    named
                    className="block"
                  />
                </td>
                <td className={cn(CELL, LAST)}>{reviewStatusText(t, process.reviewStatus)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
