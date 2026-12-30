/**
 * „Was hängt an diesem System?“: a full-width
 * panel below a system page's element card (in Expert mode beside the catalog tree) with a
 * full-width table Art · Element · Abteilung · Status of the system's dependents (`dependentsOf`): the
 * reports on the system, the KPIs on its data or DWH tables, the process steps on it and their
 * roles, the interfaces bringing data into it, the DWH tables on it or loading from it, and the
 * local reports an interface feeds from it. Archived processes do not count; a line below the
 * table names those that still name the system (#851).
 *
 * With a scenario compared (`compare` of `/r/$ref`, which the panel's „Vergleichen mit“ sets),
 * the list is the ref shown's, marked by `compareDependents`: what stays comes first,
 * highlighted with „bleibt auf dieser Plattform“, the moved (and removed) ones follow in a
 * collapsed group, each „im Szenario umgezogen“; the count line is the compare line. Without one
 * the table has no Status column. Management and Key-User mode read business words and no ids.
 */
import { refKind } from "@c4visual/api-contract";
import {
  type CompanyModel,
  compareDependents,
  dependentsOf,
  type LandscapeKey,
  type OrgKey,
  type SchemaKey,
  type StepSequences,
  semanticModel,
  tableLoads,
} from "@c4visual/model";
import {
  type DataSourceRow,
  dataSourceHoldsLabel,
  dataSourceRoleLabel,
  deriveDataSources,
  type ViewElementRefs,
} from "@c4visual/views";
import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon } from "lucide-react";
import { Fragment, type ReactNode, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "../../components/ui/button";
import {
  DropdownMenu,
  DropdownMenuChoiceItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu";
import { useContentLocale, useLocale } from "../../i18n/use-locale";
import { useRefs } from "../../lib/api";
import { refDisplayName } from "../../lib/refs";
import { cn } from "../../lib/utils";
import { useAudience } from "../../preferences/audience-provider";
import { tableBusinessName } from "../catalog/business-names";
import { CELL_LINK, ElementLink, labelText, TableLink } from "../catalog/data-sources-page";
import { useRefCompare } from "../scenarios/change-overlay";
import { compiledQuery } from "../views/compiled";
import { dslPath, nameOf, type Translate, usePlainT } from "../views/text";
import { Chip } from "../views/ui/panel";
import {
  DEPENDENTS_ID,
  type DependentRow,
  dependentRows,
  rowElement,
  splitByMark,
} from "./system-dependents";

const HEAD = "py-2.5 text-left font-semibold text-text-muted text-xs uppercase tracking-[0.04em]";
const CELL = "py-2.5 align-top";
/** Column paddings: 12px between columns, the panel's 16px at both ends. */
const FIRST = "pr-1.5 pl-4";
const MIDDLE = "px-1.5";
const LAST = "pr-4 pl-1.5";
const MONO = "ml-[5px] inline-block font-mono text-text-muted text-xs";

/** The column shares: Art, Element, Abteilung (, Status with a compared scenario). */
const SHARES = { compared: [14, 40, 19, 27], plain: [18, 52, 30] } as const;

/** „Kein Vergleich“ in the picker: no `compare` in the URL. */
const NO_COMPARE = "none";

export function SystemDependentsPanel(props: {
  readonly model: CompanyModel;
  readonly stepSequences: StepSequences;
  readonly system: LandscapeKey;
  readonly currentRef: string;
}) {
  const t = usePlainT();
  const { i18n } = useTranslation();
  const { locale } = useLocale();
  const { audience } = useAudience();
  const technical = audience === "expert";
  const headingId = useId();
  const { model, stepSequences, system, currentRef } = props;
  const compare = useRefCompare();
  // Marks only for a scenario compared directly („im Szenario umgezogen“).
  const scenario =
    compare !== undefined && compare !== currentRef && refKind(compare) === "scenario"
      ? compare
      : undefined;
  const compared = useQuery({ ...compiledQuery(scenario ?? ""), enabled: scenario !== undefined });
  const semantic = useMemo(() => semanticModel(model), [model]);
  const after = scenario === undefined ? undefined : compared.data;
  const dependents = useMemo(() => {
    const own = { stepSequences, semantic };
    if (after === undefined) return dependentsOf(model, system, own);
    return compareDependents(model, after.model, system, {
      main: own,
      scenario: { stepSequences: after.stepSequences },
    });
  }, [model, stepSequences, semantic, system, after]);
  const rows = useMemo(() => dependentRows(dependents), [dependents]);
  const collator = useMemo(() => new Intl.Collator(i18n.language), [i18n.language]);
  const sources = useMemo(
    () => deriveDataSources(model, [], semantic, collator.compare),
    [model, semantic, collator],
  );
  const tables = useMemo(
    () => new Map(sources.rows.map((row) => [row.table, row] as const)),
    [sources],
  );
  const undelivered = useMemo(
    () =>
      new Set(tableLoads(model).flatMap((load) => (load.uncovered.length > 0 ? [load.table] : []))),
    [model],
  );
  const marked = after !== undefined;
  const { stays, gone } = splitByMark(rows);
  const cell = { model, system, currentRef, technical, t, tables, undelivered, refs: sources.refs };
  return (
    <section
      id={DEPENDENTS_ID}
      aria-labelledby={headingId}
      lang={locale}
      className="min-w-0 scroll-mt-4 rounded-xl border border-border bg-surface"
      data-dependents={system}
    >
      <div className="flex flex-wrap items-center gap-3 border-border border-b px-4 py-3">
        <h2 id={headingId} className="m-0 font-semibold text-base">
          {t("explore.element.dependents.title")}
        </h2>
        <span className="text-[13px] text-text-3" data-count={rows.length}>
          {scenario === undefined
            ? t("explore.element.dependents.count", { count: rows.length })
            : marked
              ? compareLine(t, scenario, rows.length, stays.length, gone)
              : compared.isError
                ? t("explore.element.dependents.compareFailed", {
                    base: refDisplayName(scenario),
                  })
                : t("explore.element.dependents.comparing", { base: refDisplayName(scenario) })}
        </span>
        <span className="flex-1" />
        <ComparePicker
          currentRef={currentRef}
          system={system}
          scenario={scenario}
          label={t("explore.element.dependents.compareWith")}
        />
      </div>
      {rows.length === 0 ? (
        <p className="m-0 px-4 py-3 text-[13px] text-text-3">
          {t("explore.element.dependents.empty")}
        </p>
      ) : (
        <div className="relative overflow-x-auto overflow-y-hidden">
          <table
            aria-label={t("explore.element.dependents.title")}
            className="w-full table-fixed border-collapse text-[13px]"
          >
            <colgroup>
              {(marked ? SHARES.compared : SHARES.plain).map((share, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of shares
                <col key={index} style={{ width: `${share}%` }} />
              ))}
            </colgroup>
            <thead>
              <tr className="border-border border-b">
                <th scope="col" className={cn(HEAD, FIRST)}>
                  {t("explore.element.dependents.column.art")}
                </th>
                <th scope="col" className={cn(HEAD, MIDDLE)}>
                  {t("explore.element.dependents.column.element")}
                </th>
                <th scope="col" className={cn(HEAD, marked ? MIDDLE : LAST)}>
                  {t("explore.element.dependents.column.department")}
                </th>
                {marked && (
                  <th scope="col" className={cn(HEAD, LAST)}>
                    {t("explore.element.dependents.column.status")}
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {marked ? (
                <>
                  {stays.map((row) => (
                    <DependentTableRow key={row.id} row={row} marked {...cell} />
                  ))}
                  {gone.length > 0 && <GoneGroup rows={gone} cell={cell} t={t} />}
                </>
              ) : (
                rows.map((row) => <DependentTableRow key={row.id} row={row} {...cell} />)
              )}
            </tbody>
          </table>
        </div>
      )}
      {dependents.archivedProcesses.length > 0 && (
        <p
          className="m-0 border-border border-t px-4 py-3 text-[13px] text-text-3"
          data-archived-processes=""
        >
          {t("explore.element.dependents.archived")}{" "}
          {dependents.archivedProcesses.map((process, index) => (
            <Fragment key={process}>
              {index > 0 && ", "}
              <ElementLink model={model} currentRef={currentRef} element={process} />
            </Fragment>
          ))}
        </p>
      )}
    </section>
  );
}

/** „Verglichen mit <Szenario>: 50 von 51 umgezogen, 1 bleibt“ (and „, 1 entfernt“). */
function compareLine(
  t: Translate,
  scenario: string,
  total: number,
  stays: number,
  gone: readonly DependentRow[],
): string {
  const removed = gone.filter((row) => row.mark === "removed").length;
  const moved = gone.length - removed;
  const base = refDisplayName(scenario);
  return [
    t("explore.element.dependents.compared", { base, moved, count: total }),
    ...(stays === 0 ? [] : [t("explore.element.dependents.stays", { count: stays })]),
    ...(removed === 0 ? [] : [t("explore.element.dependents.removed", { count: removed })]),
  ].join(", ");
}

interface CellProps {
  readonly model: CompanyModel;
  /** The page's system: a step links its journey with it (the step itself may be on a module). */
  readonly system: LandscapeKey;
  readonly currentRef: string;
  readonly technical: boolean;
  readonly t: Translate;
  readonly tables: ReadonlyMap<SchemaKey, DataSourceRow>;
  /** DWH tables with a load no interface brings (C4V-SRC-005). */
  readonly undelivered: ReadonlySet<SchemaKey>;
  readonly refs: ViewElementRefs;
}

/** The moved and removed rows, collapsed under „32 umgezogene anzeigen“ (the „n Werte“ look). */
function GoneGroup(props: {
  readonly rows: readonly DependentRow[];
  readonly cell: CellProps;
  readonly t: Translate;
}) {
  const [open, setOpen] = useState(false);
  const { rows, t } = props;
  const removed = rows.filter((row) => row.mark === "removed").length;
  const moved = rows.length - removed;
  const label =
    removed === 0
      ? t(`explore.element.dependents.${open ? "hideMoved" : "showMoved"}`, { count: moved })
      : t(`explore.element.dependents.${open ? "hideGone" : "showGone"}`, {
          moved,
          count: removed,
        });
  return (
    <>
      <tr className="border-border border-b last:border-b-0">
        <td colSpan={4} className="py-2.5 pr-4 pl-4">
          <details
            open={open}
            onToggle={(event) => setOpen(event.currentTarget.open)}
            data-moved=""
          >
            <summary className="cursor-pointer text-accent hover:text-accent-hover">
              {label}
            </summary>
          </details>
        </td>
      </tr>
      {open &&
        rows.map((row) => <DependentTableRow key={row.id} row={row} marked {...props.cell} />)}
    </>
  );
}

function DependentTableRow(
  props: CellProps & { readonly row: DependentRow; readonly marked?: boolean },
) {
  const { row, model, currentRef, t } = props;
  const marked = props.marked === true;
  const department = departmentOf(model, row);
  return (
    <tr
      className={cn(
        "border-border border-b last:border-b-0",
        row.mark === "stays" && "bg-warning-card",
      )}
      data-dependent={row.id}
      data-art={row.art}
      data-mark={row.mark}
    >
      <td className={cn(CELL, FIRST)}>{t(`explore.element.dependents.art.${row.art}`)}</td>
      <td className={cn(CELL, MIDDLE, "hyphens-auto [overflow-wrap:anywhere]")}>
        <ElementCell {...props} />
      </td>
      <td className={cn(CELL, marked ? MIDDLE : LAST)}>
        {department !== undefined && (
          <ElementLink model={model} currentRef={currentRef} element={department} />
        )}
      </td>
      {marked && (
        <td className={cn(CELL, LAST)}>
          {row.mark === "stays" ? (
            <Chip tone="warning" className="whitespace-nowrap py-0.5">
              {t("explore.element.dependents.mark.stays")}
            </Chip>
          ) : (
            <Chip className="whitespace-nowrap py-0.5">
              {t(`explore.element.dependents.mark.${row.mark === "removed" ? "removed" : "moved"}`)}
            </Chip>
          )}
        </td>
      )}
    </tr>
  );
}

/**
 * Abteilung: the owning department of a report, KPI, role or a step's process; an interface's
 * owner; for a DWH table the owner of the system it lies in.
 */
function departmentOf(model: CompanyModel, row: DependentRow): OrgKey | undefined {
  const element = model.elements[rowElement(row)];
  if (element === undefined) return undefined;
  switch (element.kind) {
    case "report":
    case "measure":
    case "role":
    case "process":
      return element.department;
    case "interface":
      return element.owner;
    case "table": {
      const system = row.art === "table" ? row.dependent.system : undefined;
      const holder = system === undefined ? undefined : model.elements[system];
      return holder !== undefined && "owner" in holder ? holder.owner : undefined;
    }
    default:
      return undefined;
  }
}

/** Element: the dependent's name as a link, a muted detail line, Expert mode its id. */
function ElementCell(props: CellProps & { readonly row: DependentRow }) {
  const { row, model, currentRef, technical, t } = props;
  const content = useContentLocale();
  const link = (element: string) => (
    <ElementLink model={model} currentRef={currentRef} element={element as LandscapeKey} />
  );
  const id = (text: string) =>
    technical && (
      <>
        {" "}
        <span className={MONO}>
          <KeyBreaks text={text} />
        </span>
      </>
    );
  const detail = (children: ReactNode) => (
    <>
      {" "}
      <span className="text-text-muted">· {children}</span>
    </>
  );
  switch (row.art) {
    case "report":
      return (
        <>
          {link(row.dependent.report)}
          {detail(
            t("explore.element.dependents.measures", { count: row.dependent.measures.length }),
          )}
          {id(row.dependent.report)}
        </>
      );
    case "localReport":
      return (
        <>
          {link(row.dependent.report)}
          {detail(
            <>
              {t("explore.element.dependents.via")}{" "}
              <span lang={content}>
                {row.dependent.via.map((key) => nameOf(model, key)).join(", ")}
              </span>
              {" · "}
              {t("explore.element.dependents.measures", { count: row.dependent.measures.length })}
            </>,
          )}
          {id(row.dependent.report)}
        </>
      );
    case "measure":
      return (
        <>
          {link(row.dependent.measure)}
          {id(row.dependent.measure)}
        </>
      );
    case "role":
      return (
        <>
          {link(row.dependent.role)}
          {id(row.dependent.role)}
        </>
      );
    case "step": {
      const { process, step, name } = row.dependent;
      return (
        <>
          <Link
            to="/r/$ref/process/$id"
            params={{ ref: currentRef, id: dslPath(process) }}
            search={{ system: props.system }}
            lang={content}
            className={CELL_LINK}
          >
            {name ?? step}
          </Link>
          {detail(<span lang={content}>{nameOf(model, process)}</span>)}
          {id(step)}
        </>
      );
    }
    case "interface": {
      const { source, target, end } = row.dependent;
      return (
        <>
          {link(row.dependent.interface)}
          {detail(
            end === "middleware" ? (
              <>
                {t("explore.element.dependents.from")}{" "}
                <span lang={content}>{nameOf(model, source)}</span>{" "}
                {t("explore.element.dependents.to")}{" "}
                <span lang={content}>{nameOf(model, target)}</span>
              </>
            ) : (
              <>
                {t("explore.element.dependents.from")}{" "}
                <span lang={content}>{nameOf(model, end === "source" ? target : source)}</span>
              </>
            ),
          )}
          {id(row.dependent.interface)}
        </>
      );
    }
    case "table":
      return <TableCell {...props} table={row.dependent.table} />;
  }
}

/**
 * A DWH table: Expert mode its physical name (to its page) · role · what it holds; other modes
 * its business name („Kundenstamm · DWH“, as the lineage diagram's cards); both
 * „geladen aus dem <Systeme>“ of the tables it loads from.
 */
function TableCell(props: CellProps & { readonly table: SchemaKey }) {
  const { table, model, currentRef, technical, t, tables, undelivered, refs } = props;
  const content = useContentLocale();
  const row = tables.get(table);
  if (row === undefined) {
    return <ElementLink model={model} currentRef={currentRef} element={table} />;
  }
  const from = [
    ...new Set(
      row.loadsFrom.flatMap((source) => {
        const system = tables.get(source)?.system;
        return system === undefined || system === row.system ? [] : [system];
      }),
    ),
  ];
  const loaded =
    from.length === 0 ? undefined : (
      <>
        {t("explore.kpis.page.origin.loadedFromSystem")}{" "}
        <span lang={content}>{from.map((system) => nameOf(model, system)).join(", ")}</span>
      </>
    );
  if (technical) {
    const holds = labelText(t, dataSourceHoldsLabel(refs, row));
    const parts: ReactNode[] = [labelText(t, dataSourceRoleLabel(row))];
    if (holds !== "") parts.push(<span lang={content}>{holds}</span>);
    return (
      <>
        <TableLink currentRef={currentRef} table={table}>
          {row.name}
        </TableLink>{" "}
        <span className="text-text-muted">
          {"· "}
          {parts.map((part, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of parts
            <Fragment key={index}>
              {index > 0 && " · "}
              {part}
            </Fragment>
          ))}
          {loaded !== undefined && <>, {loaded}</>}
          {loaded !== undefined && undelivered.has(table) && (
            <> {t("explore.element.dependents.noInterface")}</>
          )}
        </span>{" "}
        <span className={MONO}>
          <KeyBreaks text={table} />
        </span>
      </>
    );
  }
  return (
    <>
      <TableLink currentRef={currentRef} table={table}>
        <span lang={content}>{businessName(t, model, row)}</span>
      </TableLink>
      {loaded !== undefined && (
        <>
          {" "}
          <span className="text-text-muted">· {loaded}</span>
        </>
      )}
    </>
  );
}

/**
 * „Kundenstamm · DWH“, „Kalender · DWH“: the business name every page and the lineage
 * diagram share (`tableBusinessName`); a table holding nothing keeps its physical name.
 */
function businessName(t: Translate, model: CompanyModel, row: DataSourceRow): string {
  return tableBusinessName(t, model, row.table) ?? row.name;
}

/** An id that may wrap after „:“ and „.“. */
function KeyBreaks(props: { readonly text: string }) {
  const parts = props.text.split(/(?<=[:.])/);
  return parts.map((part, index) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one fixed text
    <Fragment key={index}>
      {index > 0 && <wbr />}
      {part}
    </Fragment>
  ));
}

/**
 * „Vergleichen mit“: the scenarios other than the ref shown, and „Kein Vergleich“; picking sets
 * or clears `compare` of the page (kept on every page at the ref, as the side list's picker does).
 * Shown only when there is a scenario to compare with.
 */
function ComparePicker(props: {
  readonly currentRef: string;
  readonly system: LandscapeKey;
  readonly scenario: string | undefined;
  readonly label: string;
}) {
  const t = usePlainT();
  const refs = useRefs();
  const navigate = useNavigate();
  const scenarios = (refs.data?.refs ?? []).filter(
    (info) => info.kind === "scenario" && info.name !== props.currentRef,
  );
  if (scenarios.length === 0) return null;
  const pick = (value: string) =>
    void navigate({
      to: "/r/$ref/e/$key",
      params: { ref: props.currentRef, key: props.system },
      search: (previous) => ({ ...previous, compare: value === NO_COMPARE ? undefined : value }),
    });
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button data-dependents-compare="">
          {props.scenario === undefined
            ? props.label
            : `${props.label}: ${refDisplayName(props.scenario)}`}
          <ChevronDownIcon aria-hidden="true" className="size-4 text-text-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-64">
        <DropdownMenuRadioGroup value={props.scenario ?? NO_COMPARE} onValueChange={pick}>
          <DropdownMenuChoiceItem value={NO_COMPARE}>
            <span className="flex-1">{t("explore.element.dependents.noCompare")}</span>
          </DropdownMenuChoiceItem>
          <DropdownMenuLabel>{t("scenarios.switcher.groups.scenario")}</DropdownMenuLabel>
          {scenarios.map((info) => (
            <DropdownMenuChoiceItem key={info.name} value={info.name}>
              <span className="min-w-0 flex-1 truncate">{info.name}</span>
            </DropdownMenuChoiceItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
